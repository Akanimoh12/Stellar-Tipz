import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { gauge } from '../../common/utils/metrics.js';
import { logger } from '../../common/utils/logger.js';

/** |on-chain total - DB total| in stroops from the last reconciliation run. Issue #1900 */
export const mismatchGauge = gauge(
  'reconciliation_mismatch_stroops',
  'Absolute difference in stroops between on-chain and DB confirmed tip totals at last reconciliation',
);

/** Exported so the alert rule can compare against a configurable threshold. */
export const thresholdGauge = gauge(
  'reconciliation_mismatch_threshold_stroops',
  'Configured alert threshold for reconciliation_mismatch_stroops',
);
thresholdGauge.set(env.RECONCILIATION_ALERT_THRESHOLD_STROOPS);

export interface ReconciliationResult {
  onChainStroops: bigint;
  dbStroops: bigint;
  mismatchStroops: bigint;
  exceedsThreshold: boolean;
}

export interface ReconciliationDeps {
  /** Total confirmed tip volume according to the contract. */
  fetchOnChainTotal: () => Promise<bigint>;
  /** Total confirmed tip volume in the DB (defaults to a Prisma aggregate). */
  fetchDbTotal?: () => Promise<bigint>;
  threshold?: number;
}

async function dbConfirmedTotal(): Promise<bigint> {
  const agg = await prisma.tip.aggregate({
    where: { status: 'CONFIRMED' },
    _sum: { amountStroops: true },
  });
  return agg._sum.amountStroops ?? 0n;
}

export async function runFinancialReconciliation(
  deps: ReconciliationDeps,
): Promise<ReconciliationResult> {
  const threshold = deps.threshold ?? env.RECONCILIATION_ALERT_THRESHOLD_STROOPS;
  const [onChainStroops, dbStroops] = await Promise.all([
    deps.fetchOnChainTotal(),
    (deps.fetchDbTotal ?? dbConfirmedTotal)(),
  ]);
  const diff = onChainStroops - dbStroops;
  const mismatchStroops = diff < 0n ? -diff : diff;

  mismatchGauge.set(Number(mismatchStroops));
  thresholdGauge.set(threshold);

  const exceedsThreshold = mismatchStroops > BigInt(threshold);
  const log = { onChainStroops: String(onChainStroops), dbStroops: String(dbStroops), mismatchStroops: String(mismatchStroops), threshold };
  if (exceedsThreshold) logger.error(log, 'reconciliation mismatch above threshold');
  else logger.info(log, 'reconciliation complete');

  return { onChainStroops, dbStroops, mismatchStroops, exceedsThreshold };
}
