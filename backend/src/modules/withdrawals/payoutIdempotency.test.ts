import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockUpdate, mockTipAggregate, mockWithdrawalAggregate, mockSubmit } = vi.hoisted(() => ({
  mockUpdate: vi.fn(),
  mockTipAggregate: vi.fn(),
  mockWithdrawalAggregate: vi.fn(),
  mockSubmit: vi.fn(),
}));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    payoutSchedule: { update: mockUpdate, findUnique: vi.fn() },
    tip: { aggregate: mockTipAggregate },
    withdrawal: { aggregate: mockWithdrawalAggregate },
  },
}));

vi.mock('../../config/index.js', () => ({
  config: {
    payouts: { minAmountStroops: 1n, maxAttempts: 3, backoffBaseSeconds: 60 },
  },
}));

vi.mock('../../modules/notifications/notifications.service.js', () => ({
  createNotification: vi.fn(),
}));
vi.mock('../../common/observability/businessMetrics.js', () => ({
  observeWithdrawal: vi.fn(),
}));
vi.mock('../../common/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  clearIdempotencyStore,
  withIdempotency,
} from './payoutIdempotency.js';
import { attemptPayout } from './payouts.service.js';

const schedule = {
  id: 'ps-1',
  userId: 'user-1',
  thresholdStroops: 1n,
  cadence: 'MANUAL' as const,
  consecutiveFailures: 0,
  user: { id: 'user-1', stellarAddress: 'GA1' },
};

const now = new Date('2026-01-01T00:00:00Z');

describe('payout idempotency helper (issue #1898)', () => {
  beforeEach(() => {
    clearIdempotencyStore();
  });

  it('runs the operation once under concurrent replay and returns the same result', async () => {
    const operation = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { txHash: 'tx-1' };
    });

    const results = await Promise.all(
      Array.from({ length: 20 }, () => withIdempotency('key-1', operation)),
    );

    expect(operation).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.replayed)).toHaveLength(19);
    expect(results.every((r) => r.result.txHash === 'tx-1')).toBe(true);
  });

  it('returns the stored result on sequential replay without re-running', async () => {
    const operation = vi.fn(async () => ({ n: 1 }));
    const first = await withIdempotency('key-2', operation);
    const second = await withIdempotency('key-2', operation);

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual(first.result);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('runs independently for different keys', async () => {
    const operation = vi.fn(async () => ({ ok: true }));
    await Promise.all([withIdempotency('a', operation), withIdempotency('b', operation)]);
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('persists a failed result and rethrows it on replay', async () => {
    const operation = vi.fn(async () => {
      throw new Error('network down');
    });

    await expect(withIdempotency('key-3', operation)).rejects.toThrow('network down');
    await expect(withIdempotency('key-3', operation)).rejects.toThrow('network down');
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('does not wrap the operation when no key is supplied', async () => {
    const operation = vi.fn(async () => ({ ok: true }));
    await Promise.all([withIdempotency(undefined, operation), withIdempotency(undefined, operation)]);
    expect(operation).toHaveBeenCalledTimes(2);
  });
});

describe('attemptPayout idempotency (issue #1898)', () => {
  beforeEach(() => {
    clearIdempotencyStore();
    vi.clearAllMocks();
    mockTipAggregate.mockResolvedValue({ _sum: { amountStroops: 50_000_000n } });
    mockWithdrawalAggregate.mockResolvedValue({ _sum: { amount: 0n } });
    mockUpdate.mockResolvedValue({});
    mockSubmit.mockResolvedValue({ txHash: 'tx-1', netAmountStroops: '49000000' });
  });

  it('submits and updates only once for concurrent attempts with one key', async () => {
    const results = await Promise.all([
      attemptPayout(schedule, now, mockSubmit, 'idem-1'),
      attemptPayout(schedule, now, mockSubmit, 'idem-1'),
    ]);

    expect(results.map((r) => r.status)).toEqual(['SUCCESS', 'SUCCESS']);
    expect(results[0].txHash).toBe('tx-1');
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledTimes(1);

    const replay = await attemptPayout(schedule, now, mockSubmit, 'idem-1');
    expect(replay).toEqual(results[0]);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps existing no-key behaviour (each call submits)', async () => {
    await attemptPayout(schedule, now, mockSubmit);
    await attemptPayout(schedule, now, mockSubmit);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
  });
});
