/* global fetch, AbortSignal */
import { randomUUID } from 'node:crypto';
import { prisma } from '../../db/prisma.js';
import { BadRequestError, NotFoundError } from '../../common/errors/AppError.js';
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signPayload,
} from './webhooks.signing.js';

export const DELIVERY_TIMEOUT_MS = 10_000;

export type FetchFn = typeof fetch;

export interface WebhookTarget {
  id: string;
  url: string;
  secret: string;
}

export interface SendResult {
  deliveryId: string;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  error?: string;
}

/**
 * POST a signed event to a webhook endpoint. Every event — real, test ping or
 * replay — goes through this function, so they are all signed identically.
 */
export async function sendSignedEvent(
  target: WebhookTarget,
  event: string,
  data: unknown,
  opts: { deliveryId?: string; fetchFn?: FetchFn; now?: () => number } = {},
): Promise<SendResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? Date.now;
  const deliveryId = opts.deliveryId ?? randomUUID();
  const timestamp = Math.floor(now() / 1000);
  const body = JSON.stringify({
    id: deliveryId,
    event,
    createdAt: new Date(now()).toISOString(),
    data,
  });

  const started = now();
  try {
    const res = await fetchFn(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Stellar-Tipz-Webhooks/1.0',
        [EVENT_HEADER]: event,
        [DELIVERY_HEADER]: deliveryId,
        [TIMESTAMP_HEADER]: String(timestamp),
        [SIGNATURE_HEADER]: signPayload(target.secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    return { deliveryId, ok: res.ok, status: res.status, latencyMs: now() - started };
  } catch (err) {
    return {
      deliveryId,
      ok: false,
      status: null,
      latencyMs: now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function findOwnedWebhook(userId: string, webhookId: string) {
  const webhook = await prisma.webhookSubscription.findUnique({ where: { id: webhookId } });
  // Respond 404 (not 403) so ids belonging to other users are not revealed.
  if (!webhook || webhook.userId !== userId) throw new NotFoundError('Webhook not found');
  return webhook;
}

async function deliverAndRecord(
  webhook: WebhookTarget,
  event: string,
  payload: unknown,
  replayOfId: string | null,
  fetchFn?: FetchFn,
) {
  const delivery = await prisma.webhookDelivery.create({
    data: {
      webhookId: webhook.id,
      event,
      payload: payload as object,
      replayOfId,
      status: 'PENDING',
    },
  });
  const result = await sendSignedEvent(webhook, event, payload, {
    deliveryId: delivery.id,
    fetchFn,
  });
  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      status: result.ok ? 'SUCCESS' : 'FAILED',
      responseCode: result.status,
      latencyMs: result.latencyMs,
      attempts: 1,
    },
  });
  return result;
}

/** Issue #1907 — send a signed `ping` event so integrators can verify their setup. */
export async function sendTestPing(userId: string, webhookId: string, fetchFn?: FetchFn) {
  const webhook = await findOwnedWebhook(userId, webhookId);
  const result = await deliverAndRecord(
    webhook,
    'ping',
    { webhookId: webhook.id, message: 'Test ping from Stellar Tipz' },
    null,
    fetchFn,
  );
  return {
    deliveryId: result.deliveryId,
    delivered: result.ok,
    responseStatus: result.status,
    latencyMs: result.latencyMs,
    ...(result.error ? { error: result.error } : {}),
  };
}

/** Issue #1906 — resend a past delivery as a new attempt linked to the original. */
export async function replayDelivery(userId: string, deliveryId: string, fetchFn?: FetchFn) {
  const original = await prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { webhook: true },
  });
  if (!original || !original.webhook || original.webhook.userId !== userId) {
    throw new NotFoundError('Delivery not found');
  }
  if (!original.event) throw new BadRequestError('Delivery has no event to replay');

  const result = await deliverAndRecord(
    original.webhook,
    original.event,
    original.payload,
    original.id,
    fetchFn,
  );
  return {
    deliveryId: result.deliveryId,
    replayOf: original.id,
    delivered: result.ok,
    responseStatus: result.status,
    latencyMs: result.latencyMs,
    ...(result.error ? { error: result.error } : {}),
  };
}
