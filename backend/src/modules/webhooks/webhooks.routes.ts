import { Router } from 'express'
import { requireAuth } from '../auth/auth.middleware.js'
import { env } from '../../config/env.js'
import { mergeOpenApiPaths } from '../../../docs/openapi.js'
import {
  listDeliveriesController,
  getDeliveryController,
  createSubscriptionController,
  listSubscriptionsController,
  rotateSubscriptionSecretController,
  deleteSubscriptionController,
  testSubscriptionController,
  replayDeliveryController,
} from './webhooks.controller.js'
import { createRateLimiter } from '../../common/middleware/rateLimiter.js'

/** Manual sends hit third-party endpoints; cap them per user. */
export const webhookReplayRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  keyPrefix: 'rl:webhook-replay:',
})
export const webhookTestRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  keyPrefix: 'rl:webhook-test:',
})

export const webhooksRouter = Router()

webhooksRouter.post('/subscriptions', requireAuth, createSubscriptionController)
webhooksRouter.post(
  '/subscriptions/:id/rotate-secret',
  requireAuth,
  rotateSubscriptionSecretController,
)
webhooksRouter.get('/subscriptions', requireAuth, listSubscriptionsController)
webhooksRouter.delete('/subscriptions/:id', requireAuth, deleteSubscriptionController)

webhooksRouter.get('/deliveries', requireAuth, listDeliveriesController)
webhooksRouter.get('/deliveries/:id', requireAuth, getDeliveryController)
webhooksRouter.post(
  '/deliveries/:id/replay',
  requireAuth,
  webhookReplayRateLimiter,
  replayDeliveryController,
)
webhooksRouter.post('/:id/test', requireAuth, webhookTestRateLimiter, testSubscriptionController)

mergeOpenApiPaths({
  [`${env.API_BASE_PATH}/webhooks/{id}/test`]: {
    post: {
      tags: ['Webhooks'],
      summary: 'Send a signed test ping to a webhook subscription',
      description:
        'Delivers a `ping` event signed exactly like real events (X-Stellar-Tipz-Timestamp, X-Stellar-Tipz-Delivery-Id, X-Stellar-Tipz-Signature) and returns the endpoint response status and latency. Rate limited to 10/min per user.',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '200': { description: '{ data: { deliveryId, delivered, responseStatus, latencyMs, error? } }' },
        '403': { description: 'Not your subscription' },
        '404': { description: 'Subscription not found' },
        '429': { description: 'Rate limited' },
      },
    },
  },
  [`${env.API_BASE_PATH}/webhooks/deliveries/{id}/replay`]: {
    post: {
      tags: ['Webhooks'],
      summary: 'Replay a webhook delivery',
      description:
        'Queues a new delivery of the original event payload, linked to the original via replayOfId. Rate limited to 10/min per user.',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '202': { description: '{ data: { deliveryId, replayOf, status: "PENDING" } }' },
        '400': { description: 'Delivery has no stored payload' },
        '403': { description: 'Not your delivery' },
        '404': { description: 'Delivery not found' },
        '429': { description: 'Rate limited' },
      },
    },
  },
})
