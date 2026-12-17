import { prisma } from '../../db/prisma.js'
import { logger } from '../../common/utils/logger.js'
import { BadRequestError, NotFoundError } from '../../common/errors/AppError.js'
import { assertOwnership } from '../../common/utils/ownership.js'
import type { Prisma } from '@prisma/client'
import { createWebhookSigningHeaders, generateWebhookSecret } from './webhooks.signing.js'
import { assertSafeWebhookUrl, safeWebhookFetch } from './webhooks.url-safety.js'
import {
  WEBHOOK_DELIVERY_TIMEOUT_MS,
  scheduleWebhookDelivery,
} from '../../jobs/webhookDelivery.js'
import type {
  WebhookDeliveryResponse,
  WebhookDeliveryListResponse,
  WebhookSubscriptionCreateResponse,
  WebhookSubscriptionListResponse,
  WebhookSubscriptionResponse,
} from './webhooks.types.js'
import type { CreateWebhookSubscriptionInput } from './webhooks.schema.js'

type WebhookSubscriptionRow = {
  id: string
  ownerId: string
  url: string
  events: string[]
  status: string
  createdAt: Date
  updatedAt: Date
}

function toSubscription(row: WebhookSubscriptionRow): WebhookSubscriptionResponse {
  return {
    id: row.id,
    ownerId: row.ownerId,
    url: row.url,
    events: row.events,
    status: row.status as WebhookSubscriptionResponse['status'],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Creates a webhook subscription for `ownerId`. The secret is returned once. */
export async function createSubscription(
  ownerId: string,
  data: CreateWebhookSubscriptionInput,
): Promise<WebhookSubscriptionCreateResponse> {
  logger.info({ ownerId, url: data.url, events: data.events }, 'Creating webhook subscription')

  // Resolve and reject private/loopback/link-local targets at subscription time.
  // The delivery worker repeats this immediately before every request to defend
  // against DNS rebinding.
  try {
    await assertSafeWebhookUrl(data.url)
  } catch (error) {
    throw new BadRequestError(error instanceof Error ? error.message : 'Webhook URL is not allowed')
  }

  const secret = generateWebhookSecret()
  const row = await prisma.webhookSubscription.create({
    data: {
      ownerId,
      url: data.url,
      events: data.events,
      secret,
    },
  })

  return { ...toSubscription(row), secret }
}

/** Lists webhook subscriptions owned by `ownerId`. */
export async function rotateSubscriptionSecret(
  ownerId: string,
  id: string,
  overlapSeconds = 3600,
): Promise<{ secret: string; previousSecretValidUntil: string }> {
  const existing = await prisma.webhookSubscription.findUnique({ where: { id } })
  if (!existing || existing.deletedAt) {
    throw new NotFoundError(`Webhook subscription ${id} not found`)
  }
  assertOwnership(
    existing.ownerId,
    ownerId,
    'You can only rotate your own webhook subscription secret',
  )

  const secret = generateWebhookSecret()
  const previousSecretExpiresAt = new Date(Date.now() + overlapSeconds * 1000)
  await prisma.webhookSubscription.update({
    where: { id },
    data: {
      secret,
      previousSecret: existing.secret,
      previousSecretExpiresAt,
    },
  })

  logger.info({ ownerId, subscriptionId: id, overlapSeconds }, 'Webhook signing secret rotated')
  return { secret, previousSecretValidUntil: previousSecretExpiresAt.toISOString() }
}

export async function listSubscriptions(
  ownerId: string,
  page: number,
  limit: number,
): Promise<WebhookSubscriptionListResponse> {
  logger.info({ ownerId, page, limit }, 'Listing webhook subscriptions')

  const where = { ownerId, deletedAt: null }
  const skip = (page - 1) * limit

  const [rows, total] = await Promise.all([
    prisma.webhookSubscription.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.webhookSubscription.count({ where }),
  ])

  return { entries: rows.map(toSubscription), total, page, limit }
}

/** Soft-deletes a webhook subscription. Only the owner may delete it. */
export async function deleteSubscription(ownerId: string, id: string): Promise<void> {
  const existing = await prisma.webhookSubscription.findUnique({ where: { id } })
  if (!existing || existing.deletedAt) {
    throw new NotFoundError(`Webhook subscription ${id} not found`)
  }
  assertOwnership(existing.ownerId, ownerId, 'You can only delete your own webhook subscriptions')

  await prisma.webhookSubscription.update({
    where: { id },
    data: { deletedAt: new Date(), status: 'DISABLED' },
  })

  logger.info({ ownerId, subscriptionId: id }, 'Webhook subscription deleted')
}

export async function listDeliveries(
  ownerId: string,
  page: number,
  limit: number,
  subscriptionId?: string,
  status?: string,
): Promise<WebhookDeliveryListResponse> {
  logger.info({ page, limit, subscriptionId, status }, 'Listing webhook deliveries')

  const where: Record<string, unknown> = {
    subscription: { ownerId, deletedAt: null },
  }
  if (subscriptionId) where.subscriptionId = subscriptionId
  if (status) where.status = status

  const skip = (page - 1) * limit

  const [deliveries, total] = await Promise.all([
    prisma.webhookDelivery.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.webhookDelivery.count({ where }),
  ])

  const entries: WebhookDeliveryResponse[] = deliveries.map((d) => ({
    id: d.id,
    subscriptionId: d.subscriptionId,
    status: d.status,
    responseCode: d.responseCode,
    attempts: d.attempts,
    nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }))

  return { entries, total, page, limit }
}

export async function getDelivery(ownerId: string, id: string): Promise<WebhookDeliveryResponse> {
  logger.info({ id }, 'Fetching webhook delivery')

  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id },
    include: { subscription: { select: { ownerId: true, deletedAt: true } } },
  })
  if (!delivery) throw new NotFoundError(`Webhook delivery ${id} not found`)
  if (delivery.subscription.deletedAt) throw new NotFoundError(`Webhook delivery ${id} not found`)
  assertOwnership(delivery.subscription.ownerId, ownerId)

  return {
    id: delivery.id,
    subscriptionId: delivery.subscriptionId,
    status: delivery.status,
    responseCode: delivery.responseCode,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
    createdAt: delivery.createdAt.toISOString(),
    updatedAt: delivery.updatedAt.toISOString(),
  }
}

export interface WebhookTestResult {
  deliveryId: string
  delivered: boolean
  responseStatus: number | null
  latencyMs: number
  error?: string
}

/**
 * POST /webhooks/:id/test — issue #1907.
 * Sends a signed `ping` event right away (not via the queue) so integrators
 * get the result in the response. Signing and SSRF checks are the same as
 * for real events: createWebhookSigningHeaders + safeWebhookFetch, exactly
 * as the delivery worker does.
 */
export async function sendTestPing(
  ownerId: string,
  id: string,
  options: { fetchFn?: typeof fetch; now?: () => number } = {},
): Promise<WebhookTestResult> {
  const now = options.now ?? Date.now
  const subscription = await prisma.webhookSubscription.findUnique({ where: { id } })
  if (!subscription || subscription.deletedAt) {
    throw new NotFoundError(`Webhook subscription ${id} not found`)
  }
  assertOwnership(subscription.ownerId, ownerId, 'You can only test your own webhook subscriptions')

  const envelope = {
    event: 'ping',
    timestamp: new Date(now()).toISOString(),
    data: { subscriptionId: subscription.id, message: 'Test ping from Stellar Tipz' },
  }
  const delivery = await prisma.webhookDelivery.create({
    data: {
      subscriptionId: subscription.id,
      event: 'ping',
      payload: envelope as Prisma.InputJsonValue,
    },
  })

  const body = JSON.stringify(envelope)
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Stellar-Tipz-Webhook-Bot/1.0',
    ...createWebhookSigningHeaders(subscription.secret, body, delivery.id),
  }

  const started = now()
  let responseStatus: number | null = null
  let error: string | undefined
  try {
    const response = await safeWebhookFetch(
      subscription.url,
      { method: 'POST', headers, body, signal: AbortSignal.timeout(WEBHOOK_DELIVERY_TIMEOUT_MS) },
      { fetchFn: options.fetchFn },
    )
    responseStatus = response.status
    await response.body?.cancel().catch(() => undefined)
  } catch (err) {
    error = err instanceof Error ? err.message : 'Webhook transport failure'
  }
  const latencyMs = now() - started
  const delivered = responseStatus !== null && responseStatus >= 200 && responseStatus < 300

  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: { status: delivered ? 'SUCCESS' : 'FAILED', responseCode: responseStatus, attempts: 1 },
  })
  logger.info({ ownerId, subscriptionId: id, deliveryId: delivery.id, responseStatus, latencyMs }, 'Webhook test ping sent')

  return { deliveryId: delivery.id, delivered, responseStatus, latencyMs, ...(error ? { error } : {}) }
}

export interface WebhookReplayResult {
  deliveryId: string
  replayOf: string
  status: 'PENDING'
}

/**
 * POST /webhooks/deliveries/:id/replay — issue #1906.
 * Creates a new PENDING delivery linked to the original (replayOfId) and
 * enqueues it on the normal delivery queue, so it is signed, retried and
 * recorded exactly like the original event.
 */
export async function replayDelivery(ownerId: string, id: string): Promise<WebhookReplayResult> {
  const original = await prisma.webhookDelivery.findUnique({
    where: { id },
    include: { subscription: true },
  })
  if (!original || original.subscription.deletedAt) {
    throw new NotFoundError(`Webhook delivery ${id} not found`)
  }
  assertOwnership(original.subscription.ownerId, ownerId, 'You can only replay your own webhook deliveries')
  if (original.payload === null || original.payload === undefined) {
    throw new BadRequestError('This delivery predates payload storage and cannot be replayed')
  }

  const replay = await prisma.webhookDelivery.create({
    data: {
      subscriptionId: original.subscriptionId,
      event: original.event,
      payload: original.payload as Prisma.InputJsonValue,
      replayOfId: original.id,
    },
  })
  await scheduleWebhookDelivery(
    original.subscription.url,
    original.payload,
    { deliveryId: replay.id, subscriptionId: original.subscriptionId },
    original.subscription.secret,
  )
  logger.info({ ownerId, deliveryId: replay.id, replayOf: original.id }, 'Webhook delivery replay queued')

  return { deliveryId: replay.id, replayOf: original.id, status: 'PENDING' }
}
