import { Router } from 'express';
import { env } from '../../config/env.js';
import { mergeOpenApiPaths, type OpenApiPaths } from '../../docs/openapi.js';
import { optionalAuth, requireAuth, requireRole } from '../auth/auth.middleware.js';
import { ADMIN_ROLE } from '../admin/admin.middleware.js';
import * as flagsController from './flags.controller.js';

/** Public: `GET /flags`. Identifies the caller when a valid token is sent but never rejects. */
export const flagsRouter = Router();
flagsRouter.get('/', optionalAuth, flagsController.getFlagsController);

/** Admin CRUD, mounted at `/admin/flags`. Mutations write their own before/after audit entry. */
export const adminFlagsRouter = Router();
adminFlagsRouter.use(requireAuth, requireRole(ADMIN_ROLE));
adminFlagsRouter.get('/', flagsController.listFlagsController);
adminFlagsRouter.post('/', flagsController.createFlagController);
adminFlagsRouter.patch('/:key', flagsController.updateFlagController);
adminFlagsRouter.delete('/:key', flagsController.deleteFlagController);

const base = env.API_BASE_PATH;

const flagSchema = {
  type: 'object',
  properties: {
    key: { type: 'string', example: 'tips.new_flow' },
    description: { type: 'string', nullable: true },
    enabled: { type: 'boolean' },
    rolloutPercentage: { type: 'integer', minimum: 0, maximum: 100 },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
  required: ['key', 'enabled', 'rolloutPercentage', 'createdAt', 'updatedAt'],
};

const adminErrors = {
  '401': { description: 'Missing or invalid access token' },
  '403': { description: 'Admin role required' },
};

const paths: OpenApiPaths = {
  [`${base}/flags`]: {
    get: {
      tags: ['Flags'],
      summary: 'Get feature flags for the current user',
      description:
        'Returns a `{ key: boolean }` map. Percentage rollouts bucket by a hash of the flag key and user id (token user, else `?userId=`); anonymous callers only receive flags rolled out to 100%. Cached for 60 seconds.',
      parameters: [{ name: 'userId', in: 'query', required: false, schema: { type: 'string' } }],
      responses: {
        '200': {
          description: 'Evaluated flags',
          content: {
            'application/json': {
              schema: { type: 'object', additionalProperties: { type: 'boolean' } },
            },
          },
        },
      },
    },
  },
  [`${base}/admin/flags`]: {
    get: {
      tags: ['Flags'],
      summary: 'List all feature flags (admin)',
      responses: {
        '200': {
          description: 'Flag definitions',
          content: {
            'application/json': {
              schema: { type: 'object', properties: { data: { type: 'array', items: flagSchema } } },
            },
          },
        },
        ...adminErrors,
      },
    },
    post: {
      tags: ['Flags'],
      summary: 'Create a feature flag (admin)',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                description: { type: 'string' },
                enabled: { type: 'boolean' },
                rolloutPercentage: { type: 'integer', minimum: 0, maximum: 100 },
              },
              required: ['key'],
            },
          },
        },
      },
      responses: {
        '201': { description: 'Created' },
        '409': { description: 'Flag already exists' },
        ...adminErrors,
      },
    },
  },
  [`${base}/admin/flags/{key}`]: {
    patch: {
      tags: ['Flags'],
      summary: 'Update a feature flag (admin)',
      parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                description: { type: 'string', nullable: true },
                enabled: { type: 'boolean' },
                rolloutPercentage: { type: 'integer', minimum: 0, maximum: 100 },
              },
            },
          },
        },
      },
      responses: { '200': { description: 'Updated' }, '404': { description: 'Not found' }, ...adminErrors },
    },
    delete: {
      tags: ['Flags'],
      summary: 'Delete a feature flag (admin)',
      parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '204': { description: 'Deleted' }, '404': { description: 'Not found' }, ...adminErrors },
    },
  },
};

mergeOpenApiPaths(paths);
