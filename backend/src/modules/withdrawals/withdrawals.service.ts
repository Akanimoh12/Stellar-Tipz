import type { WithdrawalStatus } from "@prisma/client";
import { prisma } from "../../db/prisma.js";
import {
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/AppError.js";

/** Human-facing step names for each stored status. */
export const STEP_BY_STATUS: Record<WithdrawalStatus, string> = {
  PENDING: "requested",
  PROCESSING: "submitted",
  COMPLETED: "confirmed",
  FAILED: "failed",
};

export interface TimelineEntry {
  step: string;
  status: WithdrawalStatus;
  at: string;
  txHash: string | null;
  note: string | null;
}

export interface WithdrawalTimeline {
  withdrawalId: string;
  currentStatus: WithdrawalStatus;
  txHash: string | null;
  timeline: TimelineEntry[];
}

/**
 * Moves a withdrawal to a new status and records the transition atomically.
 * Pass the tx hash when the withdrawal is submitted on-chain.
 */
export async function transitionWithdrawal(
  withdrawalId: string,
  status: WithdrawalStatus,
  opts: { txHash?: string; note?: string } = {},
) {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.withdrawal.update({
      where: { id: withdrawalId },
      data: { status, ...(opts.txHash ? { txHash: opts.txHash } : {}) },
    });
    await tx.withdrawalStatusEvent.create({
      data: {
        withdrawalId,
        status,
        txHash: opts.txHash ?? updated.txHash ?? null,
        note: opts.note ?? null,
      },
    });
    return updated;
  });
}

/** Returns every recorded status transition for a withdrawal, oldest first. */
export async function getWithdrawalTimeline(
  withdrawalId: string,
  requesterId: string,
  isAdmin = false,
): Promise<WithdrawalTimeline> {
  const withdrawal = await prisma.withdrawal.findUnique({
    where: { id: withdrawalId },
    include: {
      statusEvents: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!withdrawal) throw new NotFoundError("Withdrawal not found");
  if (withdrawal.userId !== requesterId && !isAdmin) {
    throw new ForbiddenError("You cannot view this withdrawal");
  }

  const timeline: TimelineEntry[] = withdrawal.statusEvents.map((e) => ({
    step: STEP_BY_STATUS[e.status],
    status: e.status,
    at: e.createdAt.toISOString(),
    // Only expose the hash from the submitted step onwards.
    txHash: e.status === "PENDING" ? null : e.txHash,
    note: e.note,
  }));

  // Withdrawals created before transitions were stored: synthesize the request step.
  if (timeline.length === 0 || timeline[0].status !== "PENDING") {
    timeline.unshift({
      step: "requested",
      status: "PENDING",
      at: withdrawal.createdAt.toISOString(),
      txHash: null,
      note: null,
    });
  }

  return {
    withdrawalId: withdrawal.id,
    currentStatus: withdrawal.status,
    txHash: withdrawal.status === "PENDING" ? null : withdrawal.txHash,
    timeline,
  };
}
