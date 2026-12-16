import { Worker, type Job } from 'bullmq';
import { config } from '../config/index.js';
import { prisma, prismaIncludingDeleted } from '../db/prisma.js';
import { bullConnection } from '../db/redis.js';
import { recordRetentionPruned } from '../common/observability/metrics.js';
import { logger } from '../common/utils/logger.js';
import { attachDeadLetterHandler } from './deadLetter.js';
import {
  getRetentionQueue,
  RETENTION_QUEUE,
  type RetentionJobData,
} from './retention.queue.js';
import { scheduleRepeatable } from './scheduler.js';

export const RETENTION_DAYS = {
  notification: 90,
  authChallenge: 1,
  webhookDelivery: 90,
  analyticsDaily: 730,
  eventLog: 365,
} as const;

export interface RetentionRunResult {
  dryRun: boolean;
  pruned: Record<string, number>;
  archivedEventLogs: number;
}

function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

async function deleteInBatches<T extends { id: string }>(
  model: { findMany: Function; deleteMany: Function },
  where: Record<string, unknown>,
  batchSize: number,
): Promise<number> {
  let total = 0;
  while (true) {
    const rows = (await model.findMany({
      where,
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    })) as T[];
    if (rows.length === 0) return total;

    const result = await model.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    total += result.count;
    if (rows.length < batchSize) return total;
  }
}

async function archiveAndDeleteEventLogs(olderThan: Date, batchSize: number): Promise<number> {
  let total = 0;
  while (true) {
    const rows = await prisma.eventLog.findMany({
      where: { createdAt: { lt: olderThan } },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    if (rows.length === 0) return total;

    await prisma.$transaction(async (tx) => {
      await tx.eventLogArchive.createMany({
        data: rows.map((row) => ({
          sourceId: row.id,
          topic: row.topic,
          ledger: row.ledger,
          txHash: row.txHash,
          data: row.data,
          createdAt: row.createdAt,
        })),
        skipDuplicates: true,
      });
      await tx.eventLog.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    });
    total += rows.length;
    if (rows.length < batchSize) return total;
  }
}

export async function runRetentionPrune(
  now = new Date(),
  batchSize = config.retention.batchSize,
  dryRun = config.retention.dryRun,
): Promise<RetentionRunResult> {
  const pruned: Record<string, number> = {};
  const notificationCutoff = cutoff(now, RETENTION_DAYS.notification);
  const webhookDeliveryCutoff = cutoff(now, RETENTION_DAYS.webhookDelivery);
  const analyticsDailyCutoff = cutoff(now, RETENTION_DAYS.analyticsDaily);
  const eventLogCutoff = cutoff(now, RETENTION_DAYS.eventLog);

  const jobs = [
    ['Notification', prismaIncludingDeleted.notification, { createdAt: { lt: notificationCutoff } }],
    ['AuthChallenge', prisma.authChallenge, { expiresAt: { lt: now } }],
    ['WebhookDelivery', prisma.webhookDelivery, { createdAt: { lt: webhookDeliveryCutoff } }],
    ['AnalyticsDaily', prisma.analyticsDaily, { date: { lt: analyticsDailyCutoff } }],
  ] as const;

  if (dryRun) {
    for (const [name, model, where] of jobs) {
      pruned[name] = await model.count({ where: where as never });
    }

    const archivedEventLogs = await prisma.eventLog.count({
      where: { createdAt: { lt: eventLogCutoff } },
    });
    pruned.EventLog = archivedEventLogs;

    const totalEligible = Object.values(pruned).reduce((sum, count) => sum + count, 0);
    logger.info(
      {
        dryRun: true,
        asOf: now.toISOString(),
        preview: pruned,
        archivedEventLogs,
        totalEligible,
      },
      'Data retention dry-run preview complete (no records deleted)',
    );

    return { dryRun: true, pruned, archivedEventLogs };
  }

  for (const [name, model, where] of jobs) {
    const count = await deleteInBatches(model, where, batchSize);
    pruned[name] = count;
    recordRetentionPruned(name, count);
  }

  const archivedEventLogs = await archiveAndDeleteEventLogs(eventLogCutoff, batchSize);
  pruned.EventLog = archivedEventLogs;
  recordRetentionPruned('EventLog', archivedEventLogs);

  return { dryRun: false, pruned, archivedEventLogs };
}

export function createRetentionWorker(): Worker {
  const worker = new Worker<RetentionJobData>(
    RETENTION_QUEUE,
    async (job: Job<RetentionJobData>) => {
      const dryRun = job.data?.dryRun ?? config.retention.dryRun;
      const result = await runRetentionPrune(new Date(), config.retention.batchSize, dryRun);
      logger.info(
        { jobId: job.id, ...result },
        dryRun ? 'Data retention dry-run complete' : 'Data retention prune complete',
      );
      return result;
    },
    { connection: bullConnection },
  );
  worker.on('failed', (job, err) => logger.error({ err, jobId: job?.id }, 'Data retention job failed'));
  attachDeadLetterHandler(worker, RETENTION_QUEUE);
  return worker;
}

export async function scheduleRetentionPrune(): Promise<void> {
  await scheduleRepeatable({
    queue: getRetentionQueue(),
    name: 'prune',
    pattern: config.retention.pruneCron,
  });
}