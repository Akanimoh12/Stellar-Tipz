import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/prisma.js', () => ({
  prisma: {
    tip: { findUnique: vi.fn(), groupBy: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
  },
}));

import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { topSupportersCache } from '../src/modules/tips/tips.service.js';

const app = createApp();
const HASH = 'a'.repeat(64);

const tipRow = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  txHash: HASH,
  ledger: 100,
  fromAddress: 'GFROM',
  toAddress: 'GTO',
  amountStroops: 1_000_000n,
  networkFee: 100n,
  tokenCode: 'XLM',
  isAnonymous: false,
  status: 'CONFIRMED',
  message: 'gm',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  senderId: null,
  recipientId: null,
  ...over,
});

describe('GET /tips/by-tx/:hash (#1893)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the serialized tip', async () => {
    vi.mocked(prisma.tip.findUnique).mockResolvedValue(tipRow() as never);
    const res = await request(app).get(`/api/v1/tips/by-tx/${HASH}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      indexed: true,
      status: 'CONFIRMED',
      tip: { txHash: HASH, amountStroops: '1000000', networkFee: '100', fromAddress: 'GFROM' },
    });
  });

  it('normalizes uppercase hashes', async () => {
    vi.mocked(prisma.tip.findUnique).mockResolvedValue(tipRow() as never);
    await request(app).get(`/api/v1/tips/by-tx/${'A'.repeat(64)}`);
    expect(prisma.tip.findUnique).toHaveBeenCalledWith({ where: { txHash: HASH } });
  });

  it('reports a clear PENDING status', async () => {
    vi.mocked(prisma.tip.findUnique).mockResolvedValue(tipRow({ status: 'PENDING' }) as never);
    const res = await request(app).get(`/api/v1/tips/by-tx/${HASH}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('PENDING');
  });

  it('masks the sender of anonymous tips', async () => {
    vi.mocked(prisma.tip.findUnique).mockResolvedValue(tipRow({ isAnonymous: true }) as never);
    const res = await request(app).get(`/api/v1/tips/by-tx/${HASH}`);
    expect(res.body.tip.fromAddress).toBeNull();
  });

  it('returns 404 with indexed:false when unknown', async () => {
    vi.mocked(prisma.tip.findUnique).mockResolvedValue(null);
    const res = await request(app).get(`/api/v1/tips/by-tx/${HASH}`);
    expect(res.status).toBe(404);
    expect(res.body.error.details).toEqual({ txHash: HASH, indexed: false });
  });

  it('rejects malformed hashes with 400', async () => {
    const res = await request(app).get('/api/v1/tips/by-tx/not-a-hash');
    expect(res.status).toBe(400);
    expect(prisma.tip.findUnique).not.toHaveBeenCalled();
  });
});

describe('GET /creators/:id/top-supporters (#1894)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    topSupportersCache.clear();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ stellarAddress: 'GCREATOR' } as never);
    vi.mocked(prisma.tip.groupBy).mockResolvedValue([
      { fromAddress: 'GALICE', isAnonymous: false, _sum: { amountStroops: 900n }, _count: { _all: 3 } },
      { fromAddress: 'GSECRET', isAnonymous: true, _sum: { amountStroops: 500n }, _count: { _all: 1 } },
    ] as never);
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { stellarAddress: 'GALICE', username: 'alice', displayName: 'Alice' },
    ] as never);
  });

  it('returns a ranked list with anonymous tippers masked', async () => {
    const res = await request(app).get('/api/v1/creators/c1/top-supporters?period=weekly');
    expect(res.status).toBe(200);
    expect(res.body.period).toBe('WEEKLY');
    expect(res.body.supporters).toEqual([
      { rank: 1, anonymous: false, stellarAddress: 'GALICE', username: 'alice', displayName: 'Alice', totalStroops: '900', tipCount: 3 },
      { rank: 2, anonymous: true, stellarAddress: null, username: null, displayName: 'Anonymous', totalStroops: '500', tipCount: 1 },
    ]);
    expect(JSON.stringify(res.body)).not.toContain('GSECRET');
    const args = vi.mocked(prisma.tip.groupBy).mock.calls[0][0] as { where: Record<string, unknown> };
    expect(args.where).toMatchObject({ toAddress: 'GCREATOR', status: 'CONFIRMED' });
    expect(args.where.createdAt).toBeDefined();
  });

  it('serves repeated requests from the 5 minute cache', async () => {
    await request(app).get('/api/v1/creators/c1/top-supporters');
    const res = await request(app).get('/api/v1/creators/c1/top-supporters');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('max-age=300');
    expect(prisma.tip.groupBy).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown period', async () => {
    const res = await request(app).get('/api/v1/creators/c1/top-supporters?period=yearly');
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown creator', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    const res = await request(app).get('/api/v1/creators/nope/top-supporters');
    expect(res.status).toBe(404);
  });
});
