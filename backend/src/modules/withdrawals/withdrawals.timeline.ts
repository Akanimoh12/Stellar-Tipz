import { prisma } from '../../db/prisma.js';
import { ForbiddenError, NotFoundError } from '../../common/errors/AppError.js';
import { logger } from '../../common/utils/logger.js';

/**
 * Withdrawal status timeline (issue #1899).
 *
 * Steps: REQUESTED -> SUBMITTED -> CONFIRMED | FAILED. Each transition is
 * appended to WithdrawalStatusEvent so the timeline shows every step in order.
 */
export type WithdrawalStep = 'REQUESTED' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';

/** Withdrawal status written when a step is reached. */
const STATUS_BY_STEP: Partial<Record<WithdrawalStep, 'CONFIRMED' | 'FAILED'>> = {
  CONFIRMED: 'CONFIRMED',
  FAILED: 'FAILED',
};

export interface TimelineEntry {
  step: Lowercase<WithdrawalStep>;
  at: string;
  txHash: string | null;
  note: string | null;
}

export interface WithdrawalTimelineDto {
  withdrawalId: string;
  status: string;
  txHash: string | null;
  timeline: TimelineEntry[];
}

/**
 * Appends a transition. Best-effort: a failure to log must never fail the
 * money-moving operation that triggered it.
 */
export async function recordWithdrawalStep(
  withdrawalId: string,
  step: WithdrawalStep,
  opts: { txHash?: string | null; note?: string; at?: Date } = {},
): Promise<void> {
  try {
    await prisma.withdrawalStatusEvent.create({
      data: {
        withdrawalId,
        step,
        txHash: opts.txHash ?? null,
        note: opts.note ?? null,
        ...(opts.at ? { createdAt: opts.at } : {}),
      },
    });
  } catch (err) {
    logger.error({ err, withdrawalId, step }, 'Failed to record withdrawal status event');
  }
}

/**
 * Moves a withdrawal to CONFIRMED or FAILED and records the step atomically.
 * Use this instead of updating Withdrawal.status directly.
 */
export async function transitionWithdrawal(
  withdrawalId: string,
  step: 'CONFIRMED' | 'FAILED',
  opts: { note?: string } = {},
) {
  const status = STATUS_BY_STEP[step]!;
  return prisma.$transaction(async (tx) => {
    const withdrawal = await tx.withdrawal.update({
      where: { id: withdrawalId },
      data: { status, ...(step === 'CONFIRMED' ? { confirmedAt: new Date() } : {}) },
    });
    await tx.withdrawalStatusEvent.create({
      data: { withdrawalId, step, txHash: withdrawal.txHash, note: opts.note ?? null },
    });
    return withdrawal;
  });
}

/** Every recorded transition for the caller's withdrawal, oldest first. */
export async function getWithdrawalTimeline(
  withdrawalId: string,
  requesterId: string,
): Promise<WithdrawalTimelineDto> {
  const withdrawal = await prisma.withdrawal.findUnique({ where: { id: withdrawalId } });
  if (!withdrawal) throw new NotFoundError('Withdrawal not found');
  if (withdrawal.userId !== requesterId) {
    throw new ForbiddenError('You cannot view this withdrawal');
  }

  const events = await prisma.withdrawalStatusEvent.findMany({
    where: { withdrawalId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const timeline: TimelineEntry[] = events.map((e) => ({
    step: e.step.toLowerCase() as TimelineEntry['step'],
    at: e.createdAt.toISOString(),
    txHash: e.step === 'REQUESTED' ? null : e.txHash,
    note: e.note,
  }));

  // Withdrawals created before transitions were stored: fall back to the row itself.
  if (!timeline.some((t) => t.step === 'requested')) {
    timeline.unshift({
      step: 'requested',
      at: withdrawal.requestedAt.toISOString(),
      txHash: null,
      note: null,
    });
  }
  if (withdrawal.txHash && !timeline.some((t) => t.step === 'submitted')) {
    timeline.splice(1, 0, {
      step: 'submitted',
      at: withdrawal.requestedAt.toISOString(),
      txHash: withdrawal.txHash,
      note: null,
    });
  }
  if (withdrawal.status !== 'PENDING' && !timeline.some((t) => t.step === withdrawal.status.toLowerCase())) {
    timeline.push({
      step: withdrawal.status.toLowerCase() as TimelineEntry['step'],
      at: (withdrawal.confirmedAt ?? withdrawal.requestedAt).toISOString(),
      txHash: withdrawal.txHash,
      note: null,
    });
  }

  return {
    withdrawalId: withdrawal.id,
    status: withdrawal.status,
    txHash: withdrawal.txHash,
    timeline,
  };
}
