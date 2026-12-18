import { Router } from 'express';
import { env } from '../../config/env.js';
import { mergeOpenApiPaths } from '../../../docs/openapi.js';
import { requireAuth } from '../auth/auth.middleware.js';
import * as emailController from './email.controller.js';

export const emailRouter = Router();

// Unsubscribe links are opened from an inbox, so they authenticate by signed token only.
emailRouter.get('/unsubscribe', emailController.unsubscribe);
emailRouter.post('/unsubscribe', emailController.unsubscribe);

emailRouter.use(requireAuth);
emailRouter.post('/notifications', emailController.send);

const base = `${env.API_BASE_PATH}/email`;

mergeOpenApiPaths({
  [`${base}/unsubscribe`]: {
    get: {
      tags: ['Email'],
      summary: 'Unsubscribe from the weekly earnings digest',
      description:
        'Public endpoint linked from the weekly earnings digest email. The signed token identifies the user; no bearer token is needed. POST is accepted for one-click unsubscribe.',
      parameters: [{ name: 'token', in: 'query', required: true, schema: { type: 'string' } }],
      responses: {
        '200': { description: 'Weekly digest disabled' },
        '400': { description: 'Missing or invalid token' },
      },
    },
  },
  [`${base}/notifications`]: {
    post: {
      tags: ['Email'],
      summary: 'Send an email notification',
      description:
        'Accepts an authenticated email notification request. If EMAIL_WEBHOOK_URL is configured, the backend forwards the delivery request to that provider; otherwise it records an auditable queued delivery.',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                to: { type: 'string', format: 'email' },
                subject: { type: 'string' },
                text: { type: 'string' },
                html: { type: 'string' },
                type: { type: 'string' },
                metadata: { type: 'object' },
              },
              required: ['to', 'subject', 'text'],
            },
          },
        },
      },
      responses: {
        '202': { description: 'Email notification accepted' },
        '400': { description: 'Invalid request body' },
        '401': { description: 'Unauthorized' },
        '502': { description: 'Email provider rejected the delivery request' },
      },
    },
  },
});
