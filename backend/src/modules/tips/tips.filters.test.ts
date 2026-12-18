/**
 * Issue #1892 — amount/date range filters on tip listings.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFindMany } = vi.hoisted(() => ({ mockFindMany: vi.fn() }));

vi.mock('../../db/prisma.js', () => ({
  prisma: { tip: { findMany: mockFindMany } },
}));

vi.mock('../../realtime/index.js', () => ({
  emitNotificationCreated: vi.fn(),
  emitTipCreated: vi.fn(),
  emitBalanceUpdated: vi.fn(),
  emitLeaderboardUpdated: vi.fn(),
}));
vi.mock('../notifications/notifications.service.js', () => ({
  persistNotification: vi.fn(),
}));
vi.mock('../../common/observability/businessMetrics.js', () => ({
  classifyFailure: vi.fn(),
  observeTip: vi.fn(),
}));
vi.mock('../analytics/analytics.cache.js', () => ({
  invalidateCreatorAnalytics: vi.fn(),
}));

import { ZodError } from 'zod';
import { getTipsQuerySchema, tipsListQuerySchema } from './tips.schema.js';
import { buildTipFilterWhere, getPaginatedTips } from './tips.service.js';

const FROM = '2026-01-01T00:00:00.000Z';
const TO = '2026-02-01T00:00:00.000Z';

function tipRow(id: string) {
  return {
    id,
    txHash: `hash-${id}`,
    ledger: 100,
    fromAddress: 'G' + 'A'.repeat(55),
    toAddress: 'G' + 'B'.repeat(55),
    amountStroops: BigInt(1000),
    status: 'PENDING',
    message: null,
    createdAt: new Date(FROM),
  };
}

beforeEach(() => vi.clearAllMocks());

describe('tip listing filters (#1892)', () => {
  it('accepts valid amount and date ranges', () => {
    const parsed = getTipsQuerySchema.parse({
      minAmount: '100',
      maxAmount: '5000',
      from: FROM,
      to: TO,
    });

    expect(parsed.minAmount).toBe('100');
    expect(parsed.to).toBe(TO);
  });

  it('rejects reversed ranges and malformed values', () => {
    expect(() =>
      getTipsQuerySchema.parse({ minAmount: '500', maxAmount: '100' }),
    ).toThrow(ZodError);
    expect(() => getTipsQuerySchema.parse({ from: TO, to: FROM })).toThrow(ZodError);
    expect(() => getTipsQuerySchema.parse({ minAmount: '1.5' })).toThrow(ZodError);
    expect(() => getTipsQuerySchema.parse({ from: 'yesterday' })).toThrow(ZodError);
    expect(() =>
      tipsListQuerySchema.parse({ minAmount: '10', maxAmount: '1' }),
    ).toThrow(ZodError);
  });

  it('builds stroop amount and ISO date Prisma filters', () => {
    expect(buildTipFilterWhere({ minAmount: '100', maxAmount: '500', from: FROM, to: TO })).toEqual({
      createdAt: { gte: new Date(FROM), lte: new Date(TO) },
      amountStroops: { gte: BigInt(100), lte: BigInt(500) },
    });
  });

  it('applies filters together with address/token filters and paginates', async () => {
    mockFindMany.mockResolvedValue([tipRow('1'), tipRow('2')]);

    const result = await getPaginatedTips({
      limit: 1,
      address: 'G' + 'A'.repeat(55),
      tokenCode: 'XLM',
      minAmount: '100',
      maxAmount: '500',
      from: FROM,
      to: TO,
    });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          amountStroops: { gte: BigInt(100), lte: BigInt(500) },
          createdAt: { gte: new Date(FROM), lte: new Date(TO) },
          tokenCode: 'XLM',
        }),
        take: 2,
      }),
    );
    expect(result.data).toHaveLength(1);
    expect(result.nextCursor).toBe('1');
  });

  it('keeps startDate/endDate aliases working', () => {
    expect(
      buildTipFilterWhere({ from: undefined, to: undefined }),
    ).toEqual({});
    expect(getTipsQuerySchema.parse({ startDate: FROM, endDate: TO }).startDate).toBe(FROM);
  });
});
