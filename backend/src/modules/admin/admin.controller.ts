import type { NextFunction, Request, Response } from 'express'
import { z } from 'zod'
import { resolveAdminActor } from './admin.middleware.js'
import {
  createAuditLogSchema,
  deadLetterJobParamsSchema,
  listAuditLogsQuerySchema,
  listDeadLetterJobsQuerySchema,
  platformStatsResponseSchema,
  purgeDeadLetterJobsQuerySchema,
  requeueDeadLetterQueueBodySchema,
} from './admin.schema.js'
import { exportAuditLogs, getPlatformStats, listAuditLogs, logAuditAction } from './admin.service.js'
import {
  MANUAL_JOB_NAMES,
  listDeadLetters,
  purgeDeadLetters,
  requeueDeadLetter,
  requeueDeadLetterQueue,
  triggerManualJob,
} from './manual-jobs.service.js';

/**
 * GET /admin/audit-logs — list audit logs with optional filtering.
 */
export async function listAuditLogsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { limit, offset, action, actor, from, to } = listAuditLogsQuerySchema.parse(req.query)
    const logs = await listAuditLogs(limit, offset, action, actor, from, to)

    res.status(200).json({ data: logs })
  } catch (err) {
    next(err)
  }
}

function csvCell(value: string): string {
  const safeValue = /^[\t\r=+\-@]/.test(value) ? `'${value}` : value
  return `"${safeValue.replaceAll('"', '""')}"`
}

export async function exportAuditLogsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { action, actor, from, to } = listAuditLogsQuerySchema.parse(req.query)
    const logs = await exportAuditLogs(action, actor, from, to)
    const rows = [
      ['id', 'actor', 'action', 'target', 'metadata', 'createdAt'],
      ...logs.map((log) => [
        log.id,
        log.actor,
        log.action,
        log.target ?? '',
        JSON.stringify(log.metadata),
        log.createdAt.toISOString(),
      ]),
    ]
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n')

    res
      .status(200)
      .type('text/csv')
      .setHeader('content-disposition', 'attachment; filename="audit-logs.csv"')
      .send(csv)
  } catch (err) {
    next(err)
  }
}

/**
 * GET /admin/stats — platform-wide statistics for the admin dashboard.
 */
export async function getPlatformStatsController(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const stats = await getPlatformStats()

    // amountStroops is a bigint in the DB and is not JSON-serialisable, so the
    // response carries it as a decimal string.
    const validated = platformStatsResponseSchema.parse({
      ...stats,
      totalTipAmountStroops: stats.totalTipAmountStroops.toString(),
    })

    res.status(200).json({ data: validated })
  } catch (err) {
    next(err)
  }
}

/**
 * POST /admin/audit-log — record an admin action in the audit trail.
 */
export async function createAuditLogController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actorId = resolveAdminActor(req)
    const { action, target, metadata } = createAuditLogSchema.parse(req.body)

    const log = await logAuditAction(actorId, action, target ?? null, metadata)

    res.status(201).json({ data: log })
  } catch (err) {
    next(err)
  }
}

const manualJobParamsSchema = z.object({
  name: z.enum(MANUAL_JOB_NAMES),
})

const manualJobBodySchema = z.object({
  params: z.record(z.string(), z.unknown()).optional().default({}),
})

/** POST /admin/jobs/:name/trigger — enqueue one scheduled job on demand. */
export async function triggerManualJobController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actorId = resolveAdminActor(req)
    const { name } = manualJobParamsSchema.parse(req.params)
    const { params } = manualJobBodySchema.parse(req.body ?? {})
    const result = await triggerManualJob(name, actorId, params)
    res.status(202).json({ data: result })
  } catch (err) {
    next(err)
  }
}

// ── Dead-letter jobs (issue #1928) ────────────────────────────────────────────

/** GET /admin/jobs/dead-letter — list dead-lettered jobs, newest failure first. */
export async function listDeadLetterJobsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = listDeadLetterJobsQuerySchema.parse(req.query);
    const jobs = await listDeadLetters(query);
    res.status(200).json({
      data: jobs,
      pagination: { limit: query.limit, offset: query.offset, count: jobs.length },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /admin/jobs/dead-letter/:id/requeue — put one dead job back on its queue. */
export async function requeueDeadLetterJobController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actorId = resolveAdminActor(req);
    const { id } = deadLetterJobParamsSchema.parse(req.params);
    const result = await requeueDeadLetter(actorId, id);
    res.status(202).json({ data: result });
  } catch (err) {
    next(err);
  }
}

/** POST /admin/jobs/dead-letter/requeue — requeue every dead job of one queue. */
export async function requeueDeadLetterQueueController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actorId = resolveAdminActor(req);
    const { queue } = requeueDeadLetterQueueBodySchema.parse(req.body ?? {});
    const result = await requeueDeadLetterQueue(actorId, queue);
    res.status(202).json({ data: result });
  } catch (err) {
    next(err);
  }
}

/** DELETE /admin/jobs/dead-letter?olderThanDays=N — purge old dead-letter rows. */
export async function purgeDeadLetterJobsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actorId = resolveAdminActor(req);
    const options = purgeDeadLetterJobsQuerySchema.parse(req.query);
    const result = await purgeDeadLetters(actorId, options);
    res.status(200).json({ data: result });
  } catch (err) {
    next(err);
  }
}
