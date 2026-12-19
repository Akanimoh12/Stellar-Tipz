import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/auth.middleware.js';
import { mergeOpenApiPaths } from '../../../docs/openapi.js';
import * as configController from './config.controller.js';
import { base, unauthorizedResponse, forbiddenResponse, badRequestResponse } from './config.openapi.js';

export const maintenanceConfigRouter = Router();
const adminGuard = [requireAuth, requireRole('admin')];

maintenanceConfigRouter.get('/maintenance', ...adminGuard, configController.getMaintenanceController);
maintenanceConfigRouter.put('/maintenance', ...adminGuard, configController.setMaintenanceController);
maintenanceConfigRouter.get('/audit-logs', ...adminGuard, configController.listConfigAuditLogsController);

const auditEntrySchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    actorId: { type: 'string' },
    action: { type: 'string', example: 'admin.config.set_fee' },
    target: { type: 'string', example: 'fee_bps' },
    before: { description: 'Value before the change; null when unknown.' },
    after: { description: 'Value the change set.' },
    ipAddress: { type: 'string', nullable: true },
    reason: { type: 'string' },
    result: { type: 'string', example: 'submitted' },
    txHash: { type: 'string', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

mergeOpenApiPaths({
  [`${base}/maintenance`]: {
    get: {
      tags: ['Admin Config'],
      summary: 'Get maintenance mode state',
      security: [{ bearerAuth: [] }],
      responses: {
        '200': {
          description: 'Whether writes are currently blocked.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  data: { type: 'object', properties: { writesBlocked: { type: 'boolean' } } },
                },
              },
            },
          },
        },
        '401': unauthorizedResponse,
        '403': forbiddenResponse,
      },
    },
    put: {
      tags: ['Admin Config'],
      summary: 'Enable or disable maintenance mode for writes',
      description:
        'While enabled, every non-GET route except authentication and this endpoint returns 503 ' +
        '`MAINTENANCE_MODE`; reads keep working. The change is recorded in the config audit log.',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                enabled: { type: 'boolean', example: true },
                reason: { type: 'string', minLength: 3, maxLength: 500, example: 'Database migration' },
              },
              required: ['enabled', 'reason'],
            },
          },
        },
      },
      responses: {
        '200': { description: 'Maintenance mode updated.' },
        '400': badRequestResponse,
        '401': unauthorizedResponse,
        '403': forbiddenResponse,
      },
    },
  },
  [`${base}/audit-logs`]: {
    get: {
      tags: ['Admin Config'],
      summary: 'Query config change audit logs',
      description: 'Returns config mutations newest-first with actor, before, after, IP and reason.',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
        { name: 'action', in: 'query', schema: { type: 'string' } },
        { name: 'actorId', in: 'query', schema: { type: 'string' } },
        { name: 'target', in: 'query', schema: { type: 'string' } },
        { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
        { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
      ],
      responses: {
        '200': {
          description: 'Config audit entries.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { data: { type: 'array', items: auditEntrySchema } },
              },
            },
          },
        },
        '400': badRequestResponse,
        '401': unauthorizedResponse,
        '403': forbiddenResponse,
      },
    },
  },
});
