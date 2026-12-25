/**
 * Live end-to-end test for the dead-letter admin API (issue #1928) on real
 * Postgres and Redis (BullMQ): a job that exhausts its retries is dead-lettered,
 * an admin requeues it, and the worker runs it again to completion. Skipped
 * unless TEST_DATABASE_URL and TEST_REDIS_URL are set — see
 * common/testing/liveServices.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Job, Worker as BullWorker } from 'bullmq';
import { TEST_DATABASE_URL, TEST_REDIS_URL, pushSchema, useLiveServices } from '../common/testing/liveServices.js';

useLiveServices();
const { Worker } = await import('bullmq');
const { prisma } = await import('../db/prisma.js');
const { bullConnection, redis } = await import('../db/redis.js');
const { getQueue, closeAllQueues } = await import('./queueFactory.js');
const { attachDeadLetterHandler, requeueDeadLetterJob, purgeDeadLetterJobs } = await import('./deadLetter.js');

async function waitFor<T>(probe: () => Promise<T | null | undefined>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.skipIf(!TEST_DATABASE_URL || !TEST_REDIS_URL)('dead-letter requeue on Postgres + Redis (live)', () => {
  const workers: BullWorker[] = [];

  beforeAll(() => {
    pushSchema();
  });
  beforeEach(async () => {
    await prisma.deadLetterJob.deleteMany();
  });
  afterAll(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    await closeAllQueues();
    await prisma.deadLetterJob.deleteMany();
    await prisma.$disconnect();
    await redis.quit();
  });

  it('requeues a dead job and the worker runs it to completion', async () => {
    const queueName = `dlq-e2e-${randomUUID().slice(0, 8)}`;
    const runs: unknown[] = [];
    const completed: Job[] = [];
    let failNext = true;

    const worker = new Worker(
      queueName,
      async (job) => {
        runs.push(job.data);
        if (failNext) {
          failNext = false;
          throw new Error('upstream unavailable');
        }
        return 'ok';
      },
      { connection: bullConnection },
    );
    workers.push(worker);
    worker.on('completed', (job) => completed.push(job));
    attachDeadLetterHandler(worker, queueName);

    const queue = getQueue(queueName);
    await queue.add('refresh', { handle: 'alice' }, { attempts: 1 });

    const dead = await waitFor(() => prisma.deadLetterJob.findFirst({ where: { queue: queueName } }));
    expect(dead).toMatchObject({ jobName: 'refresh', data: { handle: 'alice' }, failedReason: 'upstream unavailable' });

    const result = await requeueDeadLetterJob(dead.id);
    expect(result).toMatchObject({ id: dead.id, queue: queueName, jobName: 'refresh' });

    const rerun = await waitFor(async () => completed.find((job) => job.id === result.jobId));
    expect(rerun.name).toBe('refresh');
    expect(rerun.data).toEqual({ handle: 'alice' });
    expect(runs).toHaveLength(2);
    expect(await prisma.deadLetterJob.count({ where: { queue: queueName } })).toBe(0);

    await queue.obliterate({ force: true });
  });

  it('purges only dead jobs older than the cutoff', async () => {
    const day = 24 * 60 * 60 * 1000;
    await prisma.deadLetterJob.createMany({
      data: [
        { queue: 'payout', jobName: 'sweep', failedReason: 'old', attemptsMade: 3, failedAt: new Date(Date.now() - 40 * day) },
        { queue: 'payout', jobName: 'sweep', failedReason: 'new', attemptsMade: 3, failedAt: new Date(Date.now() - 2 * day) },
      ],
    });

    const { purged } = await purgeDeadLetterJobs({ olderThanDays: 30 });

    expect(purged).toBe(1);
    const left = await prisma.deadLetterJob.findMany();
    expect(left.map((row) => row.failedReason)).toEqual(['new']);
  });
});
