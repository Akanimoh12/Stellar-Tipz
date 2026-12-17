import type { Tip } from "@prisma/client";
import { prisma } from "../../db/prisma.js";
import { AppError, NotFoundError } from "../../common/errors/AppError.js";
import { TtlCache } from "../../common/utils/ttlCache.js";
import type { TopSupportersPeriod } from "./tips.schema.js";
import type {
  SerializedTip,
  TipByTxResponse,
  TopSupporter,
  TopSupportersResponse,
} from "./tips.types.js";

/** Serializes a Tip row for the API (BigInt → string, anonymity respected). */
export function serializeTip(tip: Tip): SerializedTip {
  return {
    id: tip.id,
    txHash: tip.txHash,
    ledger: tip.ledger,
    fromAddress: tip.isAnonymous ? null : tip.fromAddress,
    toAddress: tip.toAddress,
    amountStroops: tip.amountStroops.toString(),
    networkFee: tip.networkFee.toString(),
    tokenCode: tip.tokenCode,
    isAnonymous: tip.isAnonymous,
    status: tip.status,
    message: tip.message,
    createdAt: tip.createdAt.toISOString(),
  };
}

/**
 * Looks up a tip by its on-chain transaction hash (issue #1893).
 * Throws a 404 carrying `{ indexed: false }` when the indexer has not seen it yet.
 */
export async function getTipByTxHash(txHash: string): Promise<TipByTxResponse> {
  const tip = await prisma.tip.findUnique({ where: { txHash } });
  if (!tip) {
    throw new AppError(
      404,
      "Tip not found. The transaction may be unknown or not yet indexed.",
      "NOT_FOUND",
      { txHash, indexed: false },
    );
  }
  return { indexed: true, status: tip.status, tip: serializeTip(tip) };
}

// ── Top supporters (issue #1894) ─────────────────────────────────────────────

export const TOP_SUPPORTERS_TTL_MS = 5 * 60 * 1000;
export const topSupportersCache = new TtlCache<TopSupportersResponse>(
  TOP_SUPPORTERS_TTL_MS,
);

function periodStart(period: TopSupportersPeriod, now = new Date()): Date | null {
  const days = period === "WEEKLY" ? 7 : period === "MONTHLY" ? 30 : null;
  return days === null ? null : new Date(now.getTime() - days * 86_400_000);
}

/**
 * Ranked list of a creator's biggest supporters by confirmed tip volume.
 * Anonymous tips are aggregated separately and masked: no address or name is returned.
 * Results are cached for 5 minutes per (creator, period, limit).
 */
export async function getTopSupporters(
  creatorId: string,
  period: TopSupportersPeriod,
  limit: number,
): Promise<TopSupportersResponse> {
  const key = `${creatorId}:${period}:${limit}`;
  const cached = topSupportersCache.get(key);
  if (cached) return cached;

  const creator = await prisma.user.findUnique({
    where: { id: creatorId },
    select: { stellarAddress: true },
  });
  if (!creator) throw new NotFoundError("Creator not found");

  const since = periodStart(period);
  const grouped = await prisma.tip.groupBy({
    by: ["fromAddress", "isAnonymous"],
    where: {
      toAddress: creator.stellarAddress,
      status: "CONFIRMED",
      ...(since ? { createdAt: { gte: since } } : {}),
    },
    _sum: { amountStroops: true },
    _count: { _all: true },
    orderBy: { _sum: { amountStroops: "desc" } },
    take: limit,
  });

  const publicAddresses = grouped
    .filter((g) => !g.isAnonymous)
    .map((g) => g.fromAddress);
  const users = publicAddresses.length
    ? await prisma.user.findMany({
        where: { stellarAddress: { in: publicAddresses } },
        select: { stellarAddress: true, username: true, displayName: true },
      })
    : [];
  const byAddress = new Map(users.map((u) => [u.stellarAddress, u]));

  const supporters: TopSupporter[] = grouped.map((g, i) => {
    const user = g.isAnonymous ? undefined : byAddress.get(g.fromAddress);
    return {
      rank: i + 1,
      anonymous: g.isAnonymous,
      stellarAddress: g.isAnonymous ? null : g.fromAddress,
      username: user?.username ?? null,
      displayName: g.isAnonymous ? "Anonymous" : (user?.displayName ?? null),
      totalStroops: (g._sum.amountStroops ?? 0n).toString(),
      tipCount: g._count._all,
    };
  });

  const result = { creatorId, period, supporters };
  topSupportersCache.set(key, result);
  return result;
}
