import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('bullmq', () => ({ Queue: vi.fn(), Worker: vi.fn() }));
vi.mock('../db/redis.js', () => ({ bullConnection: {}, redis: {} }));
vi.mock('../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const {
  getQueueDepthStats,
  findStuckCriticalQueues,
  collectQueueDepthMetrics,
  queues,
  CRITICAL_QUEUE_MAX_WAIT_SECONDS,
} = await import('./queueFactory.js');
const { renderMetrics } = await import('../common/observability/prometheus.js');
const { logger } = await import('../common/utils/logger.js');

const NOW = Date.parse('2026-12-18T12:00:00Z');
const minutesAgo = (m: number) => NOW - m * 60_000;

/**
 * A queue whose worker has been stopped: nothing consumes the waiting list, so
 * jobs only accumulate and the earliest one keeps ageing.
 */
function stoppedWorkerQueue(name: string, enqueuedMinutesAgo: number[]) {
  const jobs = enqueuedMinutesAgo.map((m) => ({ timestamp: minutesAgo(m) }));
  return {
    name,
    getWaitingCount: vi.fn(async () => jobs.length),
    // BullMQ returns the earliest-enqueued job first when asc = true.
    getJobs: vi.fn(async (_types: string[], start: number, end: number) =>
      [...jobs].sort((a, b) => a.timestamp - b.timestamp).slice(start, end + 1),
    ),
  };
}

beforeEach(() => {
  queues.clear();
});

describe('getQueueDepthStats (issue #1929)', () => {
  it('reports the waiting count and the age of the oldest waiting job', async () => {
    const queue = stoppedWorkerQueue('subscription-charge', [2, 14, 7]);

    const stats = await getQueueDepthStats(queue as never, NOW);

    expect(stats).toEqual({
      queue: 'subscription-charge',
      critical: true,
      waiting: 3,
      oldestWaitingAgeSeconds: 14 * 60,
    });
    expect(queue.getJobs).toHaveBeenCalledWith(['waiting'], 0, 0, true);
  });

  it('reports zero age for an empty queue', async () => {
    const stats = await getQueueDepthStats(stoppedWorkerQueue('payout', []) as never, NOW);
    expect(stats).toMatchObject({ waiting: 0, oldestWaitingAgeSeconds: 0 });
  });

  it('marks non-critical queues as such', async () => {
    const stats = await getQueueDepthStats(stoppedWorkerQueue('ipfs-pin', [30]) as never, NOW);
    expect(stats.critical).toBe(false);
  });
});

describe('stuck critical queue alert (issue #1929)', () => {
  it('fires when the worker is stopped and the oldest job passes 10 minutes', async () => {
    const stopped = await getQueueDepthStats(
      stoppedWorkerQueue('subscription-charge', [11, 3]) as never,
      NOW,
    );
    expect(CRITICAL_QUEUE_MAX_WAIT_SECONDS).toBe(600);
    expect(findStuckCriticalQueues([stopped]).map((s) => s.queue)).toEqual(['subscription-charge']);
  });

  it('does not fire for a recent backlog, a healthy queue, or a non-critical queue', async () => {
    const stats = await Promise.all([
      getQueueDepthStats(stoppedWorkerQueue('payout', [9]) as never, NOW),
      getQueueDepthStats(stoppedWorkerQueue('financial-reconciliation', []) as never, NOW),
      getQueueDepthStats(stoppedWorkerQueue('ipfs-pin', [120]) as never, NOW),
    ]);
    expect(findStuckCriticalQueues(stats)).toEqual([]);
  });

  it('exports the gauges and logs an error for the stuck queue', async () => {
    queues.set('subscription-charge', stoppedWorkerQueue('subscription-charge', [25]) as never);
    queues.set('payout', stoppedWorkerQueue('payout', []) as never);

    const stats = await collectQueueDepthMetrics(NOW);
    expect(findStuckCriticalQueues(stats).map((s) => s.queue)).toEqual(['subscription-charge']);

    const text = await renderMetrics();
    expect(text).toContain('tipz_queue_waiting_jobs{queue="subscription-charge",critical="true"} 1');
    expect(text).toContain(
      'tipz_queue_oldest_waiting_job_age_seconds{queue="subscription-charge",critical="true"} 1500',
    );
    expect(text).toContain('tipz_queue_oldest_waiting_job_age_seconds{queue="payout",critical="true"} 0');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ queue: 'subscription-charge' }),
      expect.stringContaining('Critical queue is stuck'),
    );
  });
});
