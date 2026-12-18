import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/auth/jwt.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/modules/auth/jwt.js')>()),
  verifyAccessToken: vi.fn(() => ({ sub: 'u1', userId: 'u1', stellarAddress: 'GU1' })),
}));

vi.mock('../src/db/prisma.js', () => {
  const prisma = {
    withdrawal: { findUnique: vi.fn(), update: vi.fn() },
    withdrawalStatusEvent: { create: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma };
});

import { routerApp } from './helpers/routerApp.js';
import { withdrawalsRouter } from '../src/modules/withdrawals/withdrawals.routes.js';
import { prisma } from '../src/db/prisma.js';
import { transitionWithdrawal, recordWithdrawalStep } from '../src/modules/withdrawals/withdrawals.timeline.js';

const app = routerApp({ '/withdrawals': withdrawalsRouter });
const auth = { Authorization: 'Bearer token' };
const t0 = new Date('2026-01-01T00:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'w1', userId: 'u1', status: 'PENDING', txHash: null, requestedAt: t0, confirmedAt: null, ...over,
});
const ev = (step: string, at: string, txHash: string | null = null) => ({
  id: `e-${step}`, withdrawalId: 'w1', step, txHash, note: null, createdAt: new Date(at),
});

describe('GET /api/v1/withdrawals/:id/timeline (#1899)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows every transition in order with the tx hash once submitted', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(row({ status: 'CONFIRMED', txHash: 'abc' }) as never);
    vi.mocked(prisma.withdrawalStatusEvent.findMany).mockResolvedValue([
      ev('REQUESTED', '2026-01-01T00:00:00Z'),
      ev('SUBMITTED', '2026-01-01T00:00:05Z', 'abc'),
      ev('CONFIRMED', '2026-01-01T00:01:00Z', 'abc'),
    ] as never);

    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ withdrawalId: 'w1', status: 'CONFIRMED', txHash: 'abc' });
    expect(res.body.data.timeline).toEqual([
      { step: 'requested', at: '2026-01-01T00:00:00.000Z', txHash: null, note: null },
      { step: 'submitted', at: '2026-01-01T00:00:05.000Z', txHash: 'abc', note: null },
      { step: 'confirmed', at: '2026-01-01T00:01:00.000Z', txHash: 'abc', note: null },
    ]);
    expect(prisma.withdrawalStatusEvent.findMany).toHaveBeenCalledWith({
      where: { withdrawalId: 'w1' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('includes failed transitions', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(row({ status: 'FAILED', txHash: 'abc' }) as never);
    vi.mocked(prisma.withdrawalStatusEvent.findMany).mockResolvedValue([
      ev('REQUESTED', '2026-01-01T00:00:00Z'),
      ev('SUBMITTED', '2026-01-01T00:00:05Z', 'abc'),
      ev('FAILED', '2026-01-01T00:02:00Z', 'abc'),
    ] as never);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.body.data.timeline.map((t: { step: string }) => t.step)).toEqual(['requested', 'submitted', 'failed']);
  });

  it('derives steps for withdrawals created before events were stored', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(row({ txHash: 'abc' }) as never);
    vi.mocked(prisma.withdrawalStatusEvent.findMany).mockResolvedValue([]);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.body.data.timeline).toEqual([
      { step: 'requested', at: t0.toISOString(), txHash: null, note: null },
      { step: 'submitted', at: t0.toISOString(), txHash: 'abc', note: null },
    ]);
  });

  it('forbids other users', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(row({ userId: 'someone-else' }) as never);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.status).toBe(403);
  });

  it('returns 404 for unknown withdrawals and 401 without auth', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(null);
    expect((await request(app).get('/api/v1/withdrawals/x/timeline').set(auth)).status).toBe(404);
    expect((await request(app).get('/api/v1/withdrawals/x/timeline')).status).toBe(401);
  });
});

describe('withdrawal transitions (#1899)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('transitionWithdrawal updates status and stores the step with the tx hash', async () => {
    vi.mocked(prisma.withdrawal.update).mockResolvedValue({ id: 'w1', txHash: 'abc' } as never);
    await transitionWithdrawal('w1', 'FAILED', { note: 'tx_failed' });
    expect(prisma.withdrawal.update).toHaveBeenCalledWith({ where: { id: 'w1' }, data: { status: 'FAILED' } });
    expect(prisma.withdrawalStatusEvent.create).toHaveBeenCalledWith({
      data: { withdrawalId: 'w1', step: 'FAILED', txHash: 'abc', note: 'tx_failed' },
    });
  });

  it('recordWithdrawalStep never throws', async () => {
    vi.mocked(prisma.withdrawalStatusEvent.create).mockRejectedValue(new Error('db down'));
    await expect(recordWithdrawalStep('w1', 'SUBMITTED', { txHash: 'abc' })).resolves.toBeUndefined();
  });
});
