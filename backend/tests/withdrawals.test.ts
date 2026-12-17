import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/modules/auth/auth.service.js', () => ({
  verifyAccessToken: vi.fn(() => ({ userId: 'u1', stellarAddress: 'GU1', role: 'user', scopes: [] })),
}));

vi.mock('../src/db/prisma.js', () => {
  const prisma = {
    withdrawal: { findUnique: vi.fn(), update: vi.fn() },
    withdrawalStatusEvent: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma };
});

import { createApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { transitionWithdrawal } from '../src/modules/withdrawals/withdrawals.service.js';

const app = createApp();
const auth = { Authorization: 'Bearer token' };
const ev = (status: string, at: string, txHash: string | null = null) => ({
  id: `e-${status}`, withdrawalId: 'w1', status, txHash, note: null, createdAt: new Date(at),
});

describe('GET /withdrawals/:id/timeline (#1899)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows every transition in order with the tx hash once submitted', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue({
      id: 'w1', userId: 'u1', status: 'COMPLETED', txHash: 'abc', createdAt: new Date('2026-01-01T00:00:00Z'),
      statusEvents: [
        ev('PENDING', '2026-01-01T00:00:00Z'),
        ev('PROCESSING', '2026-01-01T00:01:00Z', 'abc'),
        ev('COMPLETED', '2026-01-01T00:02:00Z', 'abc'),
      ],
    } as never);

    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.currentStatus).toBe('COMPLETED');
    expect(res.body.txHash).toBe('abc');
    expect(res.body.timeline.map((t: { step: string }) => t.step)).toEqual(['requested', 'submitted', 'confirmed']);
    expect(res.body.timeline[0].txHash).toBeNull();
    expect(res.body.timeline[1]).toMatchObject({ txHash: 'abc', at: '2026-01-01T00:01:00.000Z' });
    const call = vi.mocked(prisma.withdrawal.findUnique).mock.calls[0][0] as never as { include: { statusEvents: { orderBy: unknown } } };
    expect(call.include.statusEvents.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
  });

  it('synthesizes the requested step for legacy withdrawals', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue({
      id: 'w1', userId: 'u1', status: 'PENDING', txHash: null, createdAt: new Date('2026-01-01T00:00:00Z'), statusEvents: [],
    } as never);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.body.timeline).toEqual([
      { step: 'requested', status: 'PENDING', at: '2026-01-01T00:00:00.000Z', txHash: null, note: null },
    ]);
  });

  it('includes failed transitions', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue({
      id: 'w1', userId: 'u1', status: 'FAILED', txHash: 'abc', createdAt: new Date('2026-01-01T00:00:00Z'),
      statusEvents: [ev('PENDING', '2026-01-01T00:00:00Z'), ev('PROCESSING', '2026-01-01T00:01:00Z', 'abc'), ev('FAILED', '2026-01-01T00:03:00Z', 'abc')],
    } as never);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.body.timeline.at(-1).step).toBe('failed');
  });

  it('forbids other users', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue({
      id: 'w1', userId: 'someone-else', status: 'PENDING', txHash: null, createdAt: new Date(), statusEvents: [],
    } as never);
    const res = await request(app).get('/api/v1/withdrawals/w1/timeline').set(auth);
    expect(res.status).toBe(403);
  });

  it('returns 404 for unknown withdrawals and 401 without auth', async () => {
    vi.mocked(prisma.withdrawal.findUnique).mockResolvedValue(null);
    expect((await request(app).get('/api/v1/withdrawals/x/timeline').set(auth)).status).toBe(404);
    expect((await request(app).get('/api/v1/withdrawals/x/timeline')).status).toBe(401);
  });
});

describe('transitionWithdrawal (#1899)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('updates status and stores the transition with the tx hash', async () => {
    vi.mocked(prisma.withdrawal.update).mockResolvedValue({ id: 'w1', txHash: 'abc' } as never);
    await transitionWithdrawal('w1', 'PROCESSING', { txHash: 'abc' });
    expect(prisma.withdrawal.update).toHaveBeenCalledWith({ where: { id: 'w1' }, data: { status: 'PROCESSING', txHash: 'abc' } });
    expect(prisma.withdrawalStatusEvent.create).toHaveBeenCalledWith({
      data: { withdrawalId: 'w1', status: 'PROCESSING', txHash: 'abc', note: null },
    });
  });
});
