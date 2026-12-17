/** Issue #1907 (test ping) and #1906 (delivery replay). Prisma and the queue are mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../db/prisma.js', () => ({
  prisma: {
    webhookSubscription: { findUnique: vi.fn() },
    webhookDelivery: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}));
vi.mock('../../jobs/webhookDelivery.js', () => ({
  WEBHOOK_DELIVERY_TIMEOUT_MS: 10_000,
  scheduleWebhookDelivery: vi.fn(),
}));
vi.mock('./webhooks.url-safety.js', () => ({
  assertSafeWebhookUrl: vi.fn(async (raw: string) => new URL(raw)),
  safeWebhookFetch: vi.fn(),
}));

import { prisma } from '../../db/prisma.js';
import { scheduleWebhookDelivery } from '../../jobs/webhookDelivery.js';
import { ForbiddenError, NotFoundError, BadRequestError } from '../../common/errors/AppError.js';
import { safeWebhookFetch } from './webhooks.url-safety.js';
import { replayDelivery, sendTestPing } from './webhooks.service.js';
import { verifyTimestampedWebhookSignature } from './webhooks.signing.js';

const SUB = {
  id: 'sub_1',
  ownerId: 'user_1',
  url: 'https://hooks.example.com/tipz',
  secret: 'whsec_test',
  deletedAt: null,
};

const db = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
  db.webhookDelivery.create.mockResolvedValue({ id: 'del_new' } as never);
  db.webhookDelivery.update.mockResolvedValue({} as never);
});

describe('sendTestPing (#1907)', () => {
  it('delivers a ping signed like real events and returns status + latency', async () => {
    db.webhookSubscription.findUnique.mockResolvedValue(SUB as never);
    vi.mocked(safeWebhookFetch).mockResolvedValue(new Response(null, { status: 204 }));
    let t = 1_800_000_000_000;
    const result = await sendTestPing('user_1', 'sub_1', { now: () => (t += 25) });

    expect(result).toEqual({ deliveryId: 'del_new', delivered: true, responseStatus: 204, latencyMs: 25 });

    const [url, init] = vi.mocked(safeWebhookFetch).mock.calls[0];
    expect(url).toBe(SUB.url);
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    expect(JSON.parse(body)).toMatchObject({ event: 'ping', data: { subscriptionId: 'sub_1' } });
    expect(headers['X-Stellar-Tipz-Delivery-Id']).toBe('del_new');
    expect(
      verifyTimestampedWebhookSignature({
        payload: body,
        timestamp: headers['X-Stellar-Tipz-Timestamp'],
        deliveryId: headers['X-Stellar-Tipz-Delivery-Id'],
        signature: headers['X-Stellar-Tipz-Signature'],
        secrets: [SUB.secret],
      }),
    ).toBe(true);
    expect(db.webhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'del_new' },
      data: { status: 'SUCCESS', responseCode: 204, attempts: 1 },
    });
  });

  it('reports non-2xx and transport errors without throwing', async () => {
    db.webhookSubscription.findUnique.mockResolvedValue(SUB as never);
    vi.mocked(safeWebhookFetch).mockResolvedValueOnce(new Response('nope', { status: 500 }));
    expect(await sendTestPing('user_1', 'sub_1')).toMatchObject({ delivered: false, responseStatus: 500 });

    vi.mocked(safeWebhookFetch).mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await sendTestPing('user_1', 'sub_1')).toMatchObject({
      delivered: false,
      responseStatus: null,
      error: 'ECONNREFUSED',
    });
  });

  it('rejects other users and deleted subscriptions', async () => {
    db.webhookSubscription.findUnique.mockResolvedValueOnce(SUB as never);
    await expect(sendTestPing('user_2', 'sub_1')).rejects.toBeInstanceOf(ForbiddenError);
    db.webhookSubscription.findUnique.mockResolvedValueOnce({ ...SUB, deletedAt: new Date() } as never);
    await expect(sendTestPing('user_1', 'sub_1')).rejects.toBeInstanceOf(NotFoundError);
    expect(safeWebhookFetch).not.toHaveBeenCalled();
  });
});

describe('replayDelivery (#1906)', () => {
  const payload = { event: 'tip.received', timestamp: '2026-12-01T00:00:00.000Z', data: { tipId: 't1' } };
  const original = { id: 'del_old', subscriptionId: 'sub_1', event: 'tip.received', payload, subscription: SUB };

  it('creates a new attempt linked to the original and queues it', async () => {
    db.webhookDelivery.findUnique.mockResolvedValue(original as never);
    const result = await replayDelivery('user_1', 'del_old');

    expect(result).toEqual({ deliveryId: 'del_new', replayOf: 'del_old', status: 'PENDING' });
    expect(db.webhookDelivery.create).toHaveBeenCalledWith({
      data: { subscriptionId: 'sub_1', event: 'tip.received', payload, replayOfId: 'del_old' },
    });
    expect(scheduleWebhookDelivery).toHaveBeenCalledWith(
      SUB.url,
      payload,
      { deliveryId: 'del_new', subscriptionId: 'sub_1' },
      SUB.secret,
    );
  });

  it('enforces ownership', async () => {
    db.webhookDelivery.findUnique.mockResolvedValue(original as never);
    await expect(replayDelivery('user_2', 'del_old')).rejects.toBeInstanceOf(ForbiddenError);
    expect(db.webhookDelivery.create).not.toHaveBeenCalled();
    expect(scheduleWebhookDelivery).not.toHaveBeenCalled();
  });

  it('404s for unknown deliveries and 400s when no payload was stored', async () => {
    db.webhookDelivery.findUnique.mockResolvedValueOnce(null);
    await expect(replayDelivery('user_1', 'nope')).rejects.toBeInstanceOf(NotFoundError);
    db.webhookDelivery.findUnique.mockResolvedValueOnce({ ...original, payload: null } as never);
    await expect(replayDelivery('user_1', 'del_old')).rejects.toBeInstanceOf(BadRequestError);
  });
});
