import { createHash } from 'node:crypto';
import type { Queue } from 'bullmq';
import { config } from '../config/index.js';
import { logger } from '../common/utils/logger.js';

export interface ScheduleOptions {
  /** Queue instance to register the repeatable job on. */
  queue: Queue;
  /** Unique name for the repeatable job. */
  name: string;
  /** Cron expression controlling the schedule. */
  pattern: string;
  /** Maximum number of executions of this repeatable job at once. */
  concurrency?: number;
  /**
   * Fixed delay (ms) added to every cron tick. Overrides the configured
   * `JOB_SCHEDULE_OFFSETS_SECONDS` entry and the hashed jitter. Must stay below the cron interval.
   */
  offsetMs?: number;
}

/**
 * Stable offset in [0, jitterMs) derived from the job identity, so every job gets a
 * different start time but the same job starts at the same time on every deploy.
 */
export function hashedJitterMs(queueName: string, name: string, jitterMs: number): number {
  if (jitterMs <= 0) return 0;
  const digest = createHash('sha256').update(`${queueName}:${name}`).digest();
  return digest.readUInt32BE(0) % jitterMs;
}

/** Resolves the start offset: explicit option > per-job config > hashed jitter. */
export function resolveOffsetMs(queueName: string, name: string, explicit?: number): number {
  if (explicit !== undefined) return explicit;
  const configured = config.jobs.scheduleOffsetsMs[`${queueName}:${name}`];
  if (configured !== undefined) return configured;
  return hashedJitterMs(queueName, name, config.jobs.scheduleJitterMs);
}

/**
 * Registers a repeatable (cron) job on the given queue, delayed by a per-job offset so
 * jobs do not all fire at :00. Idempotent — skips if the same name+pattern+offset is
 * already registered, and replaces a registration whose offset changed.
 */
export async function scheduleRepeatable({
  queue,
  name,
  pattern,
  concurrency = 1,
  offsetMs,
}: ScheduleOptions): Promise<void> {
  const offset = resolveOffsetMs(queue.name, name, offsetMs);
  // The offset is part of the job id (and so of BullMQ's repeat key); no offset keeps the legacy id.
  const jobId = offset > 0 ? `schedule-${name}-o${offset}` : `schedule-${name}`;

  const repeatableJobs = await queue.getRepeatableJobs();
  const samePattern = repeatableJobs.filter((j) => j.name === name && j.pattern === pattern);
  if (samePattern.some((j) => j.id === jobId || (j.id === undefined && offset === 0))) return;

  // Same schedule registered with a different offset: drop it so only one copy fires.
  for (const stale of samePattern.filter((j) => j.id?.startsWith(`schedule-${name}`))) {
    await queue.removeRepeatableByKey(stale.key);
  }

  await queue.add(name, {}, { repeat: { pattern, offset }, jobId });
  logger.info(
    { queue: queue.name, name, pattern, concurrency, offsetMs: offset },
    'Repeatable job scheduled',
  );
}
