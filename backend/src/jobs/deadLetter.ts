import type { Job, Worker } from 'bullmq';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { logger } from '../common/utils/logger.js';
import { BadRequestError, NotFoundError } from '../common/errors/AppError.js';
import { getQueue } from './queueFactory.js';

/**
 * Persists a job that exhausted all of its retry attempts so it stays
 * inspectable after BullMQ prunes it from Redis.
 */
export async function recordDeadLetter(queue: string, job: Job, err: Error): Promise<void> {
  await prisma.deadLetterJob.create({
    data: {
      queue,
      jobId: job.id ?? null,
      jobName: job.name,
      data: job.data ?? undefined,
      failedReason: err.message,
      attemptsMade: job.attemptsMade,
    },
  });
}

/**
 * Attaches a `failed` listener to a worker that writes a DeadLetterJob row
 * once a job has no more retry attempts left. Retries in progress (a job
 * that will be attempted again) are left alone — only truly exhausted jobs
 * are dead-lettered.
 */
export interface DeadLetterHandlerOptions {
  /** Leave deliberately non-retryable, domain-handled failures out of the DLQ. */
  skipUnrecoverable?: boolean;
  /** Replaces sensitive job data before DLQ persistence. */
  sanitizeData?: (data: unknown) => unknown;
}

export function attachDeadLetterHandler(
  worker: Worker,
  queue: string,
  options: DeadLetterHandlerOptions = {},
): void {
  worker.on('failed', (job, err) => {
    if (!job) {
      return;
    }

    if (options.skipUnrecoverable && err.name === 'UnrecoverableError') {
      return;
    }

    const maxAttempts = job.opts?.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) {
      return;
    }

    const deadLetterJob = options.sanitizeData
      ? ({
          id: job.id,
          name: job.name,
          data: options.sanitizeData(job.data),
          attemptsMade: job.attemptsMade,
        } as unknown as Job)
      : job;

    recordDeadLetter(queue, deadLetterJob, err).catch((dlqErr) => {
      logger.error({ err: dlqErr, queue, jobId: job.id }, 'Failed to record dead letter job');
    });
  });
}

export interface ListDeadLetterJobsOptions {
  queue?: string;
  /** Only jobs with this BullMQ job name. */
  jobName?: string;
  /** Only jobs that failed at or after this time. */
  from?: Date;
  /** Only jobs that failed at or before this time. */
  to?: Date;
  limit?: number;
  offset?: number;
}

/** Lists dead-lettered jobs, most recently failed first, for inspection. */
export async function listDeadLetterJobs(options: ListDeadLetterJobsOptions = {}) {
  const { queue, jobName, from, to, limit = 50, offset = 0 } = options;

  const where: Prisma.DeadLetterJobWhereInput = {
    ...(queue ? { queue } : {}),
    ...(jobName ? { jobName } : {}),
    ...(from || to ? { failedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  return prisma.deadLetterJob.findMany({
    where: Object.keys(where).length > 0 ? where : undefined,
    orderBy: { failedAt: 'desc' },
    take: limit,
    ...(offset > 0 ? { skip: offset } : {}),
  });
}

// ── Requeue and purge (issue #1928) ───────────────────────────────────────────

/**
 * Queues whose dead-letter rows cannot be replayed. Webhook deliveries are
 * dead-lettered with sanitized data (no URL, payload or signing secret), so a
 * requeued job could only fail again.
 */
export const NON_REPLAYABLE_DEAD_LETTER_QUEUES: ReadonlySet<string> = new Set(['webhook-delivery']);

/** Most jobs one "requeue all" call moves, so a huge backlog is drained in bounded steps. */
export const MAX_REQUEUE_PER_CALL = 1_000;

const REQUEUE_BATCH_SIZE = 100;

export interface RequeuedDeadLetterJob {
  id: string;
  queue: string;
  jobName: string;
  /** BullMQ id of the new job. */
  jobId: string;
}

export interface RequeueQueueResult {
  queue: string;
  requeued: number;
  /** Dead-letter rows still waiting in this queue (call again to continue). */
  remaining: number;
}

export interface PurgeDeadLetterJobsResult {
  purged: number;
  /** Rows that failed before this time were deleted. */
  cutoff: Date;
}

function assertReplayable(queue: string): void {
  if (NON_REPLAYABLE_DEAD_LETTER_QUEUES.has(queue)) {
    throw new BadRequestError(`Dead-letter jobs from ${queue} cannot be requeued: their data was sanitized`);
  }
}

/**
 * Deterministic BullMQ id for a requeued row. Adding the same row twice (a
 * double click, a retried request) dedupes to one job instead of running twice.
 */
function requeueJobId(deadLetterId: string): string {
  return `dlq-requeue-${deadLetterId}`;
}

/**
 * Puts one dead-lettered job back on its queue with its original name and data
 * and a fresh set of retry attempts, then removes the dead-letter row. If the
 * job fails again it is dead-lettered again as a new row.
 */
export async function requeueDeadLetterJob(id: string): Promise<RequeuedDeadLetterJob> {
  const row = await prisma.deadLetterJob.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Dead-letter job not found');
  assertReplayable(row.queue);

  const job = await getQueue(row.queue).add(row.jobName, row.data ?? {}, { jobId: requeueJobId(row.id) });
  // deleteMany: a concurrent requeue of the same row may already have removed it.
  await prisma.deadLetterJob.deleteMany({ where: { id: row.id } });

  logger.info({ deadLetterId: row.id, queue: row.queue, jobId: job.id }, 'Dead-letter job requeued');
  return { id: row.id, queue: row.queue, jobName: row.jobName, jobId: String(job.id) };
}

/**
 * Requeues every dead-lettered job of `queue`, oldest first, up to
 * {@link MAX_REQUEUE_PER_CALL}. Only rows that existed when the call started are
 * moved, so a job that fails again straight away is not requeued in a loop.
 */
export async function requeueDeadLetterJobs(queue: string): Promise<RequeueQueueResult> {
  assertReplayable(queue);
  const startedAt = new Date();
  const bullQueue = getQueue(queue);
  let requeued = 0;

  while (requeued < MAX_REQUEUE_PER_CALL) {
    const rows = await prisma.deadLetterJob.findMany({
      where: { queue, failedAt: { lte: startedAt } },
      orderBy: { failedAt: 'asc' },
      take: Math.min(REQUEUE_BATCH_SIZE, MAX_REQUEUE_PER_CALL - requeued),
    });
    if (rows.length === 0) break;

    await bullQueue.addBulk(
      rows.map((row) => ({
        name: row.jobName,
        data: row.data ?? {},
        opts: { jobId: requeueJobId(row.id) },
      })),
    );
    await prisma.deadLetterJob.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    requeued += rows.length;
  }

  const remaining = await prisma.deadLetterJob.count({ where: { queue } });
  logger.info({ queue, requeued, remaining }, 'Dead-letter queue requeued');
  return { queue, requeued, remaining };
}

/** Deletes dead-letter rows that failed more than `olderThanDays` days ago, optionally for one queue. */
export async function purgeDeadLetterJobs(options: {
  olderThanDays: number;
  queue?: string;
  now?: Date;
}): Promise<PurgeDeadLetterJobsResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.olderThanDays * 24 * 60 * 60 * 1000);
  const { count } = await prisma.deadLetterJob.deleteMany({
    where: { failedAt: { lt: cutoff }, ...(options.queue ? { queue: options.queue } : {}) },
  });

  logger.info({ purged: count, cutoff, queue: options.queue }, 'Dead-letter jobs purged');
  return { purged: count, cutoff };
}
