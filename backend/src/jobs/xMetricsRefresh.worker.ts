import { Worker } from 'bullmq';
import { prisma } from '../db/prisma.js';
import { bullConnection } from '../db/redis.js';
import { config } from '../config/index.js';
import { logger } from '../common/utils/logger.js';
import { fetchXMetrics } from '../modules/x/x.service.js';
import { DEFAULT_RATE_LIMIT_WINDOW_MS, XRateLimitError } from '../modules/x/x.rate-limit.js';
import { X_METRICS_REFRESH_QUEUE, getXMetricsRefreshQueue } from './xMetricsRefresh.queue.js';
import { scheduleRepeatable } from './scheduler.js';
import { attachDeadLetterHandler } from './deadLetter.js';

export type XMetricsRefreshResult = {
  processed: number;
  failed: number;
  /** Set when X returned 429: the run stopped and the queue should wait until then. */
  rateLimitedUntil?: Date;
};

/**
 * Refreshes cached X (Twitter) metrics for every connected account. Idempotent —
 * each handle's cached row is fully replaced by `fetchXMetrics`. One handle
 * failing (e.g. no longer found) never blocks the others, but a 429 ends the
 * run: every remaining handle would be rejected too and only burn quota
 * (issue #1932). Accounts whose X grant was revoked are skipped (issue #1933).
 */
export async function refreshAllXMetrics(): Promise<XMetricsRefreshResult> {
  const accounts = await prisma.xAccount.findMany({
    where: { status: 'CONNECTED' },
    select: { handle: true },
  });

  let processed = 0;
  let failed = 0;
  let rateLimitedUntil: Date | undefined;

  for (const account of accounts) {
    try {
      await fetchXMetrics(account.handle, { useFallback: false });
      processed++;
    } catch (err) {
      if (err instanceof XRateLimitError) {
        rateLimitedUntil = err.resetAt ?? new Date(Date.now() + DEFAULT_RATE_LIMIT_WINDOW_MS);
        logger.warn(
          { handle: account.handle, rateLimitedUntil },
          'X rate limited; stopping metrics refresh until reset',
        );
        break;
      }
      logger.error({ err, handle: account.handle }, 'Failed to refresh X metrics');
      failed++;
    }
  }

  logger.info({ processed, failed, rateLimitedUntil }, 'X metrics refresh run complete');
  return { processed, failed, ...(rateLimitedUntil ? { rateLimitedUntil } : {}) };
}

/**
 * One queue job. After a 429 the whole queue is delayed until X's reset time and
 * the job is handed back to BullMQ without consuming an attempt, so no further
 * calls are made while the quota is exhausted.
 */
export async function runXMetricsRefreshJob(
  delayQueue: (ms: number) => Promise<void>,
): Promise<void> {
  const result = await refreshAllXMetrics();
  logger.info(result, 'X metrics refresh job complete');

  if (result.rateLimitedUntil) {
    await delayQueue(Math.max(result.rateLimitedUntil.getTime() - Date.now(), 1_000));
    throw Worker.RateLimitError();
  }
}

export function createXMetricsRefreshWorker(): Worker {
  const worker: Worker = new Worker(
    X_METRICS_REFRESH_QUEUE,
    async (_job) => runXMetricsRefreshJob((ms) => worker.rateLimit(ms)),
    { connection: bullConnection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ err, jobId: job?.id }, 'X metrics refresh job failed');
  });
  attachDeadLetterHandler(worker, X_METRICS_REFRESH_QUEUE);

  return worker;
}

export async function scheduleXMetricsRefresh(): Promise<void> {
  await scheduleRepeatable({
    queue: getXMetricsRefreshQueue(),
    name: 'refresh',
    pattern: config.twitter.metricsRefreshCron,
  });
}
