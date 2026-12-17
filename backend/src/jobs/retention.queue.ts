import { getQueue } from './queueFactory.js';

export const RETENTION_QUEUE = 'retention';

export interface RetentionJobData {
  /** Override RETENTION_DRY_RUN for this specific job execution. */
  dryRun?: boolean;
}

export function getRetentionQueue() {
  return getQueue(RETENTION_QUEUE);
}

export async function enqueueRetentionPrune(data: RetentionJobData = {}) {
  return getRetentionQueue().add('prune', data);
}