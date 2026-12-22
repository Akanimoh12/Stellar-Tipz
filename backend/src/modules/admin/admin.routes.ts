import { Router } from 'express'
import { requireAuth, requireRole } from '../../modules/auth/auth.middleware.js'
import { env } from '../../config/env.js'
import { mergeOpenApiPaths } from '../../docs/openapi.js'
import { ADMIN_ROLE, auditAdminAction } from './admin.middleware.js'
import { adminFlagsRouter } from '../flags/flags.routes.js'
import * as adminController from './admin.controller.js'
import { adminConfigRouter } from './config.routes.js'
import { MAX_REQUEUE_PER_CALL } from '../../jobs/deadLetter.js';

export const adminRouter = Router()

/** Every admin route sits behind a valid access token *and* the admin role. */
const adminGuard = [requireAuth, requireRole(ADMIN_ROLE)]

adminRouter.get(
  '/audit-logs',
  ...adminGuard,
  auditAdminAction('admin.audit_logs.list'),
  adminController.listAuditLogsController,
)
adminRouter.get(
  '/audit-logs/export',
  ...adminGuard,
  auditAdminAction('admin.audit_logs.export'),
  adminController.exportAuditLogsController,
)
adminRouter.get(
  '/stats',
  ...adminGuard,
  auditAdminAction('admin.stats.read'),
  adminController.getPlatformStatsController,
)
// No auditAdminAction here: the controller writes the caller-supplied audit
// entry itself, and wrapping it would record every call twice.
adminRouter.post('/audit-log', ...adminGuard, adminController.createAuditLogController)
// Manual-job service writes a detailed success/failure audit entry including
// the operator, parameters, outcome and job id, so do not double-log here.
adminRouter.post('/jobs/:name/trigger', ...adminGuard, adminController.triggerManualJobController)

// Dead-letter job tooling (issue #1928). Requeue and purge write their own
// detailed audit entries in the manual-jobs service, so only listing is wrapped.
adminRouter.get(
  '/jobs/dead-letter',
  ...adminGuard,
  auditAdminAction('admin.dead_letter.list'),
  adminController.listDeadLetterJobsController,
);
adminRouter.post('/jobs/dead-letter/requeue', ...adminGuard, adminController.requeueDeadLetterQueueController);
adminRouter.post('/jobs/dead-letter/:id/requeue', ...adminGuard, adminController.requeueDeadLetterJobController);
adminRouter.delete('/jobs/dead-letter', ...adminGuard, adminController.purgeDeadLetterJobsController);

// Contract config, maintenance mode and the config audit log (issues #1922, #1923).
adminRouter.use('/config', adminConfigRouter)
adminRouter.use('/flags', adminFlagsRouter)

const base = `${env.API_BASE_PATH}/admin`

const auditLogSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    actor: { type: 'string' },
    action: { type: 'string' },
    target: { type: 'string', nullable: true },
    metadata: { type: 'object' },
    createdAt: { type: 'string', format: 'date-time' },
  },
  required: ['id', 'actor', 'action', 'createdAt'],
}

const deadLetterJobSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    queue: { type: 'string' },
    jobId: { type: 'string', nullable: true },
    jobName: { type: 'string' },
    data: { type: 'object', nullable: true },
    failedReason: { type: 'string' },
    attemptsMade: { type: 'integer' },
    failedAt: { type: 'string', format: 'date-time' },
  },
  required: ['id', 'queue', 'jobName', 'failedReason', 'attemptsMade', 'failedAt'],
};

const platformStatsSchema = {
  type: 'object',
  properties: {
    totalUsers: { type: 'number' },
    totalCreators: { type: 'number' },
    totalTips: { type: 'number' },
    totalTipAmountStroops: { type: 'string' },
    activeUsersLast30Days: { type: 'number' },
    totalSubscriptions: { type: 'number' },
    totalRefunds: { type: 'number' },
    averageTipAmount: { type: 'string' },
  },
  required: [
    'totalUsers',
    'totalCreators',
    'totalTips',
    'totalTipAmountStroops',
    'activeUsersLast30Days',
    'totalSubscriptions',
    'totalRefunds',
    'averageTipAmount',
  ],
}

mergeOpenApiPaths({
  [`${base}/audit-logs`]: {
    get: {
      tags: ['Admin'],
      summary: 'List audit logs',
      description: 'Returns audit logs with optional filtering. Admin only.',
      security: [{ bearerAuth: [] }],
      parameters: [
        {
          name: 'limit',
          in: 'query',
          required: false,
          schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        },
        {
          name: 'offset',
          in: 'query',
          required: false,
          schema: { type: 'integer', minimum: 0, default: 0 },
        },
        {
          name: 'action',
          in: 'query',
          required: false,
          schema: { type: 'string' },
        },
        {
          name: 'actor',
          in: 'query',
          required: false,
          schema: { type: 'string' },
        },
        {
          name: 'from',
          in: 'query',
          required: false,
          schema: { type: 'string', format: 'date-time' },
          description: 'Include entries created at or after this timestamp.',
        },
        {
          name: 'to',
          in: 'query',
          required: false,
          schema: { type: 'string', format: 'date-time' },
          description: 'Include entries created at or before this timestamp.',
        },
      ],
      responses: {
        '200': {
          description: 'List of audit logs',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  data: { type: 'array', items: auditLogSchema },
                },
              },
            },
          },
        },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
  [`${base}/audit-logs/export`]: {
    get: {
      tags: ['Admin'],
      summary: 'Export audit logs as CSV',
      description: 'Exports all audit logs matching the optional filters. Admin only.',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'action', in: 'query', schema: { type: 'string' } },
        { name: 'actor', in: 'query', schema: { type: 'string' } },
        {
          name: 'from',
          in: 'query',
          schema: { type: 'string', format: 'date-time' },
          description: 'Include entries created at or after this timestamp.',
        },
        {
          name: 'to',
          in: 'query',
          schema: { type: 'string', format: 'date-time' },
          description: 'Include entries created at or before this timestamp.',
        },
      ],
      responses: {
        '200': {
          description: 'CSV audit log export',
          content: { 'text/csv': { schema: { type: 'string' } } },
        },
        '400': { description: 'Invalid filters' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
  [`${base}/stats`]: {
    get: {
      tags: ['Admin'],
      summary: 'Get platform statistics',
      description: 'Returns platform-wide statistics. Admin only.',
      security: [{ bearerAuth: [] }],
      responses: {
        '200': {
          description: 'Platform statistics',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { data: platformStatsSchema },
              },
            },
          },
        },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
  [`${base}/audit-log`]: {
    post: {
      tags: ['Admin'],
      summary: 'Record an audit log entry',
      description: 'Records an admin action in the audit trail. Admin only.',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                action: { type: 'string', maxLength: 255, example: 'admin.user.ban' },
                target: { type: 'string', nullable: true, example: 'user-1' },
                metadata: { type: 'object', example: { reason: 'spam' } },
              },
              required: ['action'],
            },
          },
        },
      },
      responses: {
        '201': {
          description: 'Created audit log entry',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { data: auditLogSchema },
              },
            },
          },
        },
        '400': { description: 'Invalid request body' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
  [`${base}/jobs/{name}/trigger`]: {
    post: {
      tags: ['Admin'],
      summary: 'Trigger a scheduled job on demand',
      description:
        'Admin-only operational endpoint. Uses the same BullMQ queue/job name as the scheduler, rejects overlap, and audit-logs the operator and outcome.',
      security: [{ bearerAuth: [] }],
      parameters: [
        {
          name: 'name',
          in: 'path',
          required: true,
          schema: {
            type: 'string',
            enum: [
              'credit-recompute',
              'analytics-daily',
              'subscription-charge',
              'leaderboard-snapshot',
              'x-metrics-refresh',
              'discovery',
              'platform-stats',
              'payout',
              'auth-challenge-cleanup',
              'retention',
            ],
          },
        },
      ],
      requestBody: {
        required: false,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                params: {
                  type: 'object',
                  description:
                    'Job parameters. analytics-daily accepts optional date (YYYY-MM-DD); other jobs currently accept none.',
                },
              },
            },
          },
        },
      },
      responses: {
        '202': { description: 'Job accepted for execution' },
        '400': { description: 'Unknown job or invalid parameters' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
        '409': { description: 'The same job is already running or queued' },
      },
    },
  },
  [`${base}/jobs/dead-letter`]: {
    get: {
      tags: ['Admin'],
      summary: 'List dead-letter jobs',
      description:
        'Admin-only. Jobs that exhausted their retries, most recent failure first. Filter by queue, job name and failure time.',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'queue', in: 'query', required: false, schema: { type: 'string' } },
        { name: 'jobName', in: 'query', required: false, schema: { type: 'string' } },
        { name: 'from', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
        { name: 'to', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'offset', in: 'query', required: false, schema: { type: 'integer', minimum: 0, default: 0 } },
      ],
      responses: {
        '200': {
          description: 'Dead-letter jobs',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  data: { type: 'array', items: deadLetterJobSchema },
                  pagination: {
                    type: 'object',
                    properties: {
                      limit: { type: 'integer' },
                      offset: { type: 'integer' },
                      count: { type: 'integer' },
                    },
                  },
                },
              },
            },
          },
        },
        '400': { description: 'Invalid query parameters' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
    delete: {
      tags: ['Admin'],
      summary: 'Purge old dead-letter jobs',
      description: 'Admin-only. Deletes dead-letter jobs that failed more than olderThanDays days ago. Audit-logged.',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'olderThanDays', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 3650 } },
        { name: 'queue', in: 'query', required: false, schema: { type: 'string' } },
      ],
      responses: {
        '200': {
          description: 'Number of jobs purged',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  data: {
                    type: 'object',
                    properties: {
                      purged: { type: 'integer' },
                      cutoff: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
          },
        },
        '400': { description: 'Invalid query parameters' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
  [`${base}/jobs/dead-letter/{id}/requeue`]: {
    post: {
      tags: ['Admin'],
      summary: 'Requeue one dead-letter job',
      description:
        'Admin-only. Puts the job back on its original queue with its original name and data and fresh retry attempts, then removes it from the dead-letter list. Audit-logged.',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '202': { description: 'Job requeued' },
        '400': { description: 'The job belongs to a queue whose dead-letter data cannot be replayed' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
        '404': { description: 'Dead-letter job not found' },
      },
    },
  },
  [`${base}/jobs/dead-letter/requeue`]: {
    post: {
      tags: ['Admin'],
      summary: 'Requeue all dead-letter jobs of a queue',
      description: `Admin-only. Requeues up to ${MAX_REQUEUE_PER_CALL} jobs per call, oldest first; \`remaining\` reports what is left. Audit-logged.`,
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: { queue: { type: 'string', example: 'x-metrics-refresh' } },
              required: ['queue'],
            },
          },
        },
      },
      responses: {
        '202': {
          description: 'Jobs requeued',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  data: {
                    type: 'object',
                    properties: {
                      queue: { type: 'string' },
                      requeued: { type: 'integer' },
                      remaining: { type: 'integer' },
                    },
                  },
                },
              },
            },
          },
        },
        '400': { description: 'Invalid body, or a queue whose dead-letter data cannot be replayed' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden - requires admin role' },
      },
    },
  },
})
