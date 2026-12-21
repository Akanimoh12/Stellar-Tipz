import { Queue, Worker } from 'bullmq';
import { bullConnection } from '../db/redis.js';
import { env } from '../config/env.js';
import { registerClosable } from '../common/utils/lifecycle.js';
import { logger } from '../common/utils/logger.js';
import { flushNotificationBatches } from '../modules/notifications/batching.js';
import { sendWeeklyEarningsDigests } from '../modules/email/email.service.js';
import { attachDeadLetterHandler } from './deadLetter.js';

export const WEEKLY_EARNINGS_JOB = 'weekly-earnings';

/** Start a restart-safe digest sweep; the database owns pending batch state. */
export async function startNotificationDigests(): Promise<void> {
  const queue = new Queue('notification-digest', { connection: bullConnection });
  const worker = new Worker(
    'notification-digest',
    async (job) => {
      if (job.name === WEEKLY_EARNINGS_JOB) {
        const sent = await sendWeeklyEarningsDigests();
        logger.info({ sent }, 'Weekly earnings digests sent');
        return sent;
      }
      return flushNotificationBatches();
    },
    { connection: bullConnection },
  );
  worker.on('failed', (job, err) => logger.error({ err, jobId: job?.id }, 'Digest sweep failed'));
  attachDeadLetterHandler(worker, 'notification-digest');
  registerClosable({
    name: 'Notification digests',
    close: async () => {
      await worker.close();
      await queue.close();
    },
  });
  await queue.add(
    'flush',
    {},
    { repeat: { every: 10_000 }, removeOnComplete: 10, removeOnFail: 100 },
  );
  // Weekly earnings email (issue #1909); repeat keys dedupe this across restarts.
  await queue.add(
    WEEKLY_EARNINGS_JOB,
    {},
    { repeat: { pattern: env.WEEKLY_DIGEST_CRON, tz: 'UTC' }, removeOnComplete: 10, removeOnFail: 100 },
  );
}
