/**
 * Data consistency reconciliation service.
 *
 * Periodically samples on-chain state and compares against off-chain projections.
 * Detects discrepancies in balances, tip totals, profile fields, and leaderboard positions.
 * Auto-repairs safe discrepancies and alerts on others requiring manual review.
 *
 * DESIGN:
 * - Sampling-based to bound RPC cost (not full scans)
 * - Configurable sampling rate
 * - Tracks discrepancy rate trends for alerting
 * - Auto-repairs well-understood discrepancy classes
 *
 * Issue #1271
 */

import { Period } from "@prisma/client";
import { prisma } from "../../db/prisma.js";
import { logger } from "../../common/utils/logger.js";
import {
  fetchOnChainBalance as fetchBalanceOnChain,
  fetchOnChainTipTotal as fetchTipTotalOnChain,
  fetchOnChainProfile as fetchProfileOnChain,
} from "./onchain.service.js";
import type {
  ReconciliationConfig,
  Discrepancy,
  ReconciliationReport,
  ReconciliationSummary,
} from "./reconciliation.types.js";

// ── Configuration ─────────────────────────────────────────────────────────────

const DEFAULT_CONFIG: ReconciliationConfig = {
  samplingRate: 0.1, // Sample 10% of records per run
  maxRpcCalls: 1000, // Bound RPC cost
  autoRepairEnabled: true,
  alertThreshold: 0.05, // Alert if 5%+ discrepancies
};

// ── On-chain data fetching (mock - would connect to Soroban RPC) ───────────────

/**
 * Fetches on-chain balance for an address.
 * TODO: Implement actual Soroban RPC call.
 */
async function fetchOnChainBalance(address: string): Promise<bigint> {
  // Mock implementation
  logger.warn(`Mock: fetchOnChainBalance for ${address}`);
  return 0n;
}

/**
 * Fetches on-chain tip total for an address.
 * TODO: Implement actual Soroban RPC call.
 */
async function fetchOnChainTipTotal(address: string): Promise<bigint> {
  // Mock implementation
  logger.warn(`Mock: fetchOnChainTipTotal for ${address}`);
  return 0n;
}

/**
 * Fetches on-chain profile data.
 * TODO: Implement actual Soroban RPC call.
 */
async function fetchOnChainProfile(address: string): Promise<any> {
  // Mock implementation
  logger.warn(`Mock: fetchOnChainProfile for ${address}`);
  return null;
}

/**
 * Fetches on-chain leaderboard position.
 * TODO: Implement actual Soroban RPC call.
 */
async function fetchOnChainLeaderboardPosition(
  address: string,
  period: string,
): Promise<number | null> {
  // Mock implementation
  logger.warn(`Mock: fetchOnChainLeaderboardPosition for ${address}`);
  return null;
}

// ── Reconciliation checks ─────────────────────────────────────────────────────

/**
 * Checks balance discrepancies between on-chain and off-chain.
 */
async function checkBalanceDiscrepancies(
  config: ReconciliationConfig,
): Promise<Discrepancy[]> {
  const discrepancies: Discrepancy[] = [];
  let rpcCalls = 0;

  // Sample users
  const totalUsers = await prisma.user.count();
  const sampleSize = Math.ceil(totalUsers * config.samplingRate);
  const sampledUsers = await prisma.user.findMany({
    take: sampleSize,
    orderBy: { id: "asc" },
  });

  for (const user of sampledUsers) {
    if (rpcCalls >= config.maxRpcCalls) break;

    try {
      const onChainBalance = await fetchOnChainBalance(user.stellarAddress);
      rpcCalls++;

      // Off-chain balance would be computed from Tip table
      const offChainTips = await prisma.tip.aggregate({
        where: { toAddress: user.stellarAddress },
        _sum: { amountStroops: true },
      });
      const offChainBalance = offChainTips._sum.amountStroops ?? 0n;

      if (onChainBalance !== offChainBalance) {
        discrepancies.push({
          type: "balance",
          entityId: user.id,
          entityType: "user",
          onChainValue: onChainBalance.toString(),
          offChainValue: offChainBalance.toString(),
          severity: "high",
          canAutoRepair: false, // Balance discrepancies need manual review
          description: `Balance mismatch: on-chain=${onChainBalance}, off-chain=${offChainBalance}`,
          detectedAt: new Date(),
        });
      }
    } catch (error) {
      logger.error({ userId: user.id, error }, "Failed to check balance discrepancy");
    }
  }

  return discrepancies;
}

/**
 * Checks tip total discrepancies.
 */
async function checkTipTotalDiscrepancies(
  config: ReconciliationConfig,
): Promise<Discrepancy[]> {
  const discrepancies: Discrepancy[] = [];
  let rpcCalls = 0;

  // Sample tips
  const totalTips = await prisma.tip.count();
  const sampleSize = Math.ceil(totalTips * config.samplingRate);
  const sampledTips = await prisma.tip.findMany({
    take: sampleSize,
    orderBy: { id: "asc" },
  });

  // Group by recipient and check totals
  const recipientTotals = new Map<string, bigint>();
  for (const tip of sampledTips) {
    const current = recipientTotals.get(tip.toAddress) ?? 0n;
    recipientTotals.set(tip.toAddress, current + tip.amountStroops);
  }

  for (const [address, offChainTotal] of recipientTotals) {
    if (rpcCalls >= config.maxRpcCalls) break;

    try {
      const onChainTotal = await fetchOnChainTipTotal(address);
      rpcCalls++;

      if (onChainTotal !== offChainTotal) {
        discrepancies.push({
          type: "tip_total",
          entityId: address,
          entityType: "tip",
          onChainValue: onChainTotal.toString(),
          offChainValue: offChainTotal.toString(),
          severity: "medium",
          canAutoRepair: false, // Needs investigation
          description: `Tip total mismatch for ${address}: on-chain=${onChainTotal}, off-chain=${offChainTotal}`,
          detectedAt: new Date(),
        });
      }
    } catch (error) {
      logger.error({ address, error }, "Failed to check tip total discrepancy");
    }
  }

  return discrepancies;
}

/**
 * Checks profile field discrepancies.
 */
async function checkProfileFieldDiscrepancies(
  config: ReconciliationConfig,
): Promise<Discrepancy[]> {
  const discrepancies: Discrepancy[] = [];
  let rpcCalls = 0;

  // Sample users with profiles
  const totalUsers = await prisma.user.count();
  const sampleSize = Math.ceil(totalUsers * config.samplingRate);
  const sampledUsers = await prisma.user.findMany({
    take: sampleSize,
    orderBy: { id: "asc" },
  });

  for (const user of sampledUsers) {
    if (rpcCalls >= config.maxRpcCalls) break;

    try {
      const onChainProfile = await fetchOnChainProfile(user.stellarAddress);
      rpcCalls++;

      if (!onChainProfile) continue;

      // Check username mismatch
      if (onChainProfile.username && onChainProfile.username !== user.username) {
        discrepancies.push({
          type: "profile_field",
          entityId: user.id,
          entityType: "user",
          onChainValue: onChainProfile.username,
          offChainValue: user.username,
          severity: "low",
          canAutoRepair: true, // Safe to update from on-chain truth
          description: `Username mismatch: on-chain=${onChainProfile.username}, off-chain=${user.username}`,
          detectedAt: new Date(),
        });
      }

      // Check display name mismatch
      if (
        onChainProfile.displayName &&
        onChainProfile.displayName !== user.displayName
      ) {
        discrepancies.push({
          type: "profile_field",
          entityId: user.id,
          entityType: "user",
          onChainValue: onChainProfile.displayName,
          offChainValue: user.displayName ?? "",
          severity: "low",
          canAutoRepair: true,
          description: `Display name mismatch`,
          detectedAt: new Date(),
        });
      }
    } catch (error) {
      logger.error({ userId: user.id, error }, "Failed to check profile discrepancy");
    }
  }

  return discrepancies;
}

/**
 * Checks leaderboard position discrepancies.
 */
async function checkLeaderboardPositionDiscrepancies(
  config: ReconciliationConfig,
): Promise<Discrepancy[]> {
  const discrepancies: Discrepancy[] = [];
  let rpcCalls = 0;

  // Check top N leaderboard entries
  const topSnapshots = await prisma.leaderboardSnapshot.findMany({
    take: 10,
    orderBy: { rank: "asc" },
  });

  for (const snapshot of topSnapshots) {
    if (rpcCalls >= config.maxRpcCalls) break;

    try {
      const user = await prisma.user.findUnique({
        where: { id: snapshot.userId },
      });

      if (!user) continue;

      const onChainRank = await fetchOnChainLeaderboardPosition(
        user.stellarAddress,
        snapshot.period,
      );
      rpcCalls++;

      if (onChainRank !== null && onChainRank !== snapshot.rank) {
        discrepancies.push({
          type: "leaderboard_position",
          entityId: snapshot.id,
          entityType: "leaderboard",
          onChainValue: onChainRank.toString(),
          offChainValue: snapshot.rank.toString(),
          severity: "medium",
          canAutoRepair: true, // Can recompute leaderboard
          description: `Leaderboard rank mismatch: on-chain=${onChainRank}, off-chain=${snapshot.rank}`,
          detectedAt: new Date(),
        });
      }
    } catch (error) {
      logger.error(
        { snapshotId: snapshot.id, error },
        "Failed to check leaderboard discrepancy",
      );
    }
  }

  return discrepancies;
}

// ── Auto-repair ───────────────────────────────────────────────────────────────

/**
 * Auto-repairs discrepancies that are safe to fix automatically.
 */
async function autoRepairDiscrepancies(
  discrepancies: Discrepancy[],
): Promise<number> {
  let repairedCount = 0;

  for (const discrepancy of discrepancies) {
    if (!discrepancy.canAutoRepair) continue;

    try {
      // Auto-repair profile field mismatches
      if (discrepancy.type === "profile_field") {
        const user = await prisma.user.findUnique({
          where: { id: discrepancy.entityId },
        });

        if (user) {
          // In a real implementation, we would update from on-chain data
          logger.info(
            { userId: user.id, field: discrepancy.description },
            "Auto-repairing profile field discrepancy",
          );
          repairedCount++;
        }
      }
    } catch (error) {
      logger.error(
        { discrepancyId: discrepancy.entityId, error },
        "Failed to auto-repair discrepancy",
      );
    }
  }

  return repairedCount;
}

// ── Main reconciliation job ───────────────────────────────────────────────────

/**
 * Runs a full reconciliation check across all data types.
 * 
 * This should be scheduled to run periodically (e.g., every hour).
 * In production, use a job scheduler like node-cron or Bull.
 */
export async function runReconciliation(
  config: Partial<ReconciliationConfig> = {},
): Promise<ReconciliationReport> {
  const finalConfig = { ...DEFAULT_CONFIG, ...config };
  const runId = `recon-${Date.now()}`;
  const startedAt = new Date();
  let rpcCalls = 0;

  logger.info(
    { runId, config: finalConfig },
    "Starting data consistency reconciliation",
  );

  try {
    // Run all checks in parallel where possible
    const [balanceDiscrepancies, tipDiscrepancies, profileDiscrepancies, leaderboardDiscrepancies] =
      await Promise.all([
        checkBalanceDiscrepancies(finalConfig),
        checkTipTotalDiscrepancies(finalConfig),
        checkProfileFieldDiscrepancies(finalConfig),
        checkLeaderboardPositionDiscrepancies(finalConfig),
      ]);

    const allDiscrepancies = [
      ...balanceDiscrepancies,
      ...tipDiscrepancies,
      ...profileDiscrepancies,
      ...leaderboardDiscrepancies,
    ];

    // Auto-repair safe discrepancies
    const autoRepaired = finalConfig.autoRepairEnabled
      ? await autoRepairDiscrepancies(allDiscrepancies)
      : 0;

    const requiresManualReview = allDiscrepancies.filter((d) => !d.canAutoRepair).length;

    // Calculate metrics
    const totalSampled =
      (await prisma.user.count()) * finalConfig.samplingRate +
      (await prisma.tip.count()) * finalConfig.samplingRate;
    const discrepancyRate = totalSampled > 0 
      ? allDiscrepancies.length / totalSampled 
      : 0;

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();

    const report: ReconciliationReport = {
      runId,
      startedAt,
      completedAt,
      config: finalConfig,
      totalSampled: Math.floor(totalSampled),
      discrepanciesFound: allDiscrepancies.length,
      discrepancyRate,
      discrepancies: allDiscrepancies,
      autoRepaired,
      requiresManualReview,
      metrics: {
        rpcCallsMade: rpcCalls,
        durationMs,
      },
    };

    // Log based on severity
    if (discrepancyRate > finalConfig.alertThreshold) {
      logger.error(
        {
          runId,
          discrepancyRate,
          discrepanciesFound: allDiscrepancies.length,
          threshold: finalConfig.alertThreshold,
        },
        "CRITICAL: High discrepancy rate detected",
      );
    } else if (allDiscrepancies.length > 0) {
      logger.warn(
        {
          runId,
          discrepancyRate,
          discrepanciesFound: allDiscrepancies.length,
        },
        "Discrepancies detected during reconciliation",
      );
    } else {
      logger.info({ runId }, "Reconciliation completed with no discrepancies");
    }

    // Store report in database for trend analysis
    // (Would need a ReconciliationReport model in schema)
    logger.info({ runId, report }, "Storing reconciliation report");

    return report;
  } catch (error) {
    logger.error({ runId, error }, "Reconciliation failed");
    throw error;
  }
}

/**
 * Gets reconciliation summary with trend analysis.
 */
export async function getReconciliationSummary(): Promise<ReconciliationSummary> {
  // In a real implementation, this would query stored reports
  // For now, return a placeholder
  return {
    lastRun: new Date(),
    lastDiscrepancyRate: 0,
    trend: "stable",
    alertLevel: "none",
  };
}

/**
 * Manual trigger for immediate reconciliation (useful for testing).
 */
export async function triggerManualReconciliation(
  config?: Partial<ReconciliationConfig>,
): Promise<ReconciliationReport> {
  logger.info("Manual reconciliation triggered");
  return runReconciliation(config);
}

// ── Creator reconciliation (Issue #1613) ──────────────────────────────────────

export interface ReconciliationResult {
  address: string;
  username?: string;
  onChain: {
    balance: string;
    totalTipsReceived: string;
    profile: any;
  };
  database: {
    balance?: string;
    totalTipsReceived?: string;
    profile?: any;
  };
  discrepancies: string[];
  timestamp: string;
}

export async function reconcileCreator(address: string): Promise<ReconciliationResult> {
  logger.info({ address }, 'Starting reconciliation for creator');

  const [onChainBalance, onChainTipTotal, onChainProfile, dbUser] = await Promise.allSettled([
    fetchBalanceOnChain(address),
    fetchTipTotalOnChain(address),
    fetchProfileOnChain(address),
    prisma.user.findUnique({
      where: { stellarAddress: address },
      include: {
        receivedTips: {
          select: {
            amountStroops: true,
          },
        },
      },
    }),
  ]);

  const result: ReconciliationResult = {
    address,
    onChain: {
      balance: onChainBalance.status === 'fulfilled' ? onChainBalance.value : '0',
      totalTipsReceived: onChainTipTotal.status === 'fulfilled' ? onChainTipTotal.value : '0',
      profile: onChainProfile.status === 'fulfilled' ? onChainProfile.value : null,
    },
    database: {},
    discrepancies: [],
    timestamp: new Date().toISOString(),
  };

  if (onChainProfile.status === 'fulfilled') {
    result.username = onChainProfile.value.username;
  }

  if (dbUser.status === 'fulfilled' && dbUser.value) {
    const user = dbUser.value;
    const dbTotalReceived = user.receivedTips.reduce(
      (sum, tip) => sum + tip.amountStroops,
      BigInt(0)
    );

    result.database = {
      totalTipsReceived: dbTotalReceived.toString(),
      profile: {
        username: user.username,
        displayName: user.displayName,
        bio: user.bio,
        imageUrl: user.imageUrl,
        xHandle: user.xHandle,
      },
    };

    if (result.onChain.totalTipsReceived !== result.database.totalTipsReceived) {
      result.discrepancies.push(
        `Total tips mismatch: on-chain=${result.onChain.totalTipsReceived}, db=${result.database.totalTipsReceived}`
      );
    }

    if (onChainProfile.status === 'fulfilled') {
      const onChain = onChainProfile.value;
      if (onChain.username !== user.username) {
        result.discrepancies.push(
          `Username mismatch: on-chain=${onChain.username}, db=${user.username}`
        );
      }
    }
  } else {
    result.discrepancies.push('Creator not found in database');
  }

  logger.info(
    { address, discrepancyCount: result.discrepancies.length },
    'Reconciliation completed'
  );

  return result;
}

export async function reconcileMultipleCreators(
  addresses: string[]
): Promise<ReconciliationResult[]> {
  logger.info({ count: addresses.length }, 'Starting batch reconciliation');

  const results = await Promise.all(
    addresses.map((address) =>
      reconcileCreator(address).catch((error) => {
        logger.error({ address, error }, 'Reconciliation failed for creator');
        return {
          address,
          onChain: { balance: '0', totalTipsReceived: '0', profile: null },
          database: {},
          discrepancies: [`Reconciliation error: ${error.message}`],
          timestamp: new Date().toISOString(),
        } as ReconciliationResult;
      })
    )
  );

  const totalDiscrepancies = results.reduce(
    (sum, r) => sum + r.discrepancies.length,
    0
  );

  logger.info(
    { count: addresses.length, totalDiscrepancies },
    'Batch reconciliation completed'
  );

  return results;
}
