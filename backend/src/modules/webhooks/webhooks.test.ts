/* global Response, RequestInit */
/** Tests for #1906 (replay) and #1907 (test ping). Prisma is mocked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  webhookSubscription: { findUnique: vi.fn() },
  webhookDelivery: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
vi.mock('../../db/prisma.js', () => ({ prisma: db }));

import { replayDelivery, sendSignedEvent, sendTestPing } from './webhooks.service.js';
import { signPayload, verifySignature } from './webhooks.signing.js';
import { NotFoundError } from '../../common/errors/AppError.js';

const WEBHOOK = { id: 'wh1', url: 'https://example.test/hook', secret: 's3cret', userId: 'u1' };

function okFetch(status = 200) {
  return vi.fn(async () => new Response(status === 204 ? null : 'ok', { status }));
}

beforeEach(() => {
  vi.resetAllMocks();
  db.webhookDelivery.create.mockImplementation(async ({ data }) => ({ id: 'd-new', ...data }));
  db.webhookDelivery.update.mockResolvedValue({});
});

describe('signing', () => {
  it('round-trips and rejects tampering', () => {
    const sig = signPayload('k', 100, '{"a":1}');
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifySignature('k', 100, '{"a":1}', sig)).toBe(true);
    expect(verifySignature('k', 100, '{"a":2}', sig)).toBe(false);
    expect(verifySignature('other', 100, '{"a":1}', sig)).toBe(false);
  });
});

describe('sendSignedEvent', () => {
  it('sends headers whose signature verifies against the body', async () => {
    const fetchFn = okFetch();
    const res = await sendSignedEvent(WEBHOOK, 'tip.received', { x: 1 }, { fetchFn, deliveryId: 'd1' });
    expect(res).toMatchObject({ ok: true, status: 200, deliveryId: 'd1' });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const h = init.headers as Record<string, string>;
    expect(h['X-Tipz-Event']).toBe('tip.received');
    expect(verifySignature('s3cret', Number(h['X-Tipz-Timestamp']), init.body as string, h['X-Tipz-Signature'])).toBe(true);
  });

  it('reports network errors without throwing', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    const res = await sendSignedEvent(WEBHOOK, 'ping', {}, { fetchFn: fetchFn as never });
    expect(res).toMatchObject({ ok: false, status: null, error: 'ECONNREFUSED' });
  });
});

describe('sendTestPing (#1907)', () => {
  it('delivers a signed ping and returns status and latency', async () => {
    db.webhookSubscription.findUnique.mockResolvedValue(WEBHOOK);
    const fetchFn = okFetch(204);
    const out = await sendTestPing('u1', 'wh1', fetchFn);
    expect(out).toMatchObject({ deliveryId: 'd-new', delivered: true, responseStatus: 204 });
    expect(typeof out.latencyMs).toBe('number');
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const h = init.headers as Record<string, string>;
    expect(h['X-Tipz-Event']).toBe('ping');
    expect(verifySignature('s3cret', Number(h['X-Tipz-Timestamp']), init.body as string, h['X-Tipz-Signature'])).toBe(true);
    expect(db.webhookDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCESS', responseCode: 204 }) }),
    );
  });

  it('records failure status from the endpoint', async () => {
    db.webhookSubscription.findUnique.mockResolvedValue(WEBHOOK);
    const out = await sendTestPing('u1', 'wh1', okFetch(500));
    expect(out).toMatchObject({ delivered: false, responseStatus: 500 });
  });

  it("404s on someone else's webhook", async () => {
    db.webhookSubscription.findUnique.mockResolvedValue({ ...WEBHOOK, userId: 'u2' });
    await expect(sendTestPing('u1', 'wh1', okFetch())).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('replayDelivery (#1906)', () => {
  const original = { id: 'd-old', event: 'tip.received', payload: { tipId: 't1' }, webhook: WEBHOOK };

  it('creates a new attempt linked to the original', async () => {
    db.webhookDelivery.findUnique.mockResolvedValue(original);
    const fetchFn = okFetch();
    const out = await replayDelivery('u1', 'd-old', fetchFn);
    expect(db.webhookDelivery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ replayOfId: 'd-old', webhookId: 'wh1', event: 'tip.received' }),
    });
    expect(out).toMatchObject({ deliveryId: 'd-new', replayOf: 'd-old', delivered: true });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).data).toEqual({ tipId: 't1' });
  });

  it('enforces ownership', async () => {
    db.webhookDelivery.findUnique.mockResolvedValue({ ...original, webhook: { ...WEBHOOK, userId: 'u2' } });
    await expect(replayDelivery('u1', 'd-old', okFetch())).rejects.toBeInstanceOf(NotFoundError);
    expect(db.webhookDelivery.create).not.toHaveBeenCalled();
  });

  it('404s on unknown delivery', async () => {
    db.webhookDelivery.findUnique.mockResolvedValue(null);
    await expect(replayDelivery('u1', 'nope', okFetch())).rejects.toBeInstanceOf(NotFoundError);
  });
});
