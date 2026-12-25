import { z } from 'zod';

export const createAuditLogSchema = z.object({
  action: z.string().min(1).max(255),
  target: z.string().optional().nullable(),
  metadata: z.record(z.unknown()).default({}),
}).strict();

export const listAuditLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.string().optional(),
  actor: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).strict().refine(
  ({ from, to }) => from === undefined || to === undefined || from <= to,
  { message: 'from must be earlier than or equal to to' },
);

export const platformStatsResponseSchema = z.object({
  totalUsers: z.number(),
  totalCreators: z.number(),
  totalTips: z.number(),
  totalTipAmountStroops: z.string(),
  activeUsersLast30Days: z.number(),
  totalSubscriptions: z.number(),
  totalRefunds: z.number(),
  averageTipAmount: z.string(),
}).strict();

// ── Dead-letter jobs (issue #1928) ────────────────────────────────────────────

const queueNameSchema = z.string().trim().min(1).max(100);

export const listDeadLetterJobsQuerySchema = z.object({
  queue: queueNameSchema.optional(),
  jobName: z.string().trim().min(1).max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine(
  ({ from, to }) => from === undefined || to === undefined || from <= to,
  { message: 'from must be earlier than or equal to to' },
);

export const deadLetterJobParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
}).strict();

export const requeueDeadLetterQueueBodySchema = z.object({
  queue: queueNameSchema,
}).strict();

export const purgeDeadLetterJobsQuerySchema = z.object({
  olderThanDays: z.coerce.number().int().min(1).max(3650),
  queue: queueNameSchema.optional(),
}).strict();
