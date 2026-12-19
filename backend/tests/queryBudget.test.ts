/**
 * Query-count budgets for key endpoints (issue #1924).
 *
 * Each endpoint's service runs against a mocked Prisma whose every call is
 * routed through the real `queryCounterMiddleware`, then `assertMaxQueryCount`
 * fails the test when the number of queries rises above the budget. Raising a
 * budget must be a deliberate, reviewed change to this file.
 */

import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assertMaxQueryCount, queryCounterMiddleware } from './helpers/queryCounter.js';

/** Endpoint budgets: the number of Prisma operations each may run. */
const BUDGET = {
  tipsList: 1,
  profile: 3,
  leaderboard: 3,
  dashboard: 7,
} as const;

const { db } = vi.hoisted(() => ({
  db: {
    tip: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    subscription: { count: vi.fn() },
    refund: { count: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

vi.mock('../src/db/prisma.js', () => ({
  prisma: db,
  prismaIncludingDeleted: db,
}));

vi.mock('../src/db/redis.js', () => ({
  redis: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue('OK'),
    zcount: vi.fn().mockResolvedValue(0),
    zadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
  },
}));

const { getPaginatedTips } = await import('../src/modules/tips/tips.service.js');
const { getProfileByUsername } = await import('../src/modules/profiles/profiles.service.js');
const { getLeaderboard } = await import('../src/modules/leaderboard/leaderboard.service.js');
const { getPlatformStats } = await import('../src/modules/admin/admin.service.js');

/** Routes every mocked Prisma call through the real query-counting middleware. */
function countEveryQuery(): void {
  const delegates: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {
    Tip: db.tip,
    User: db.user,
    Subscription: db.subscription,
    Refund: db.refund,
  };
  const wrap = (model: string, action: string, fn: ReturnType<typeof vi.fn>) => {
    const impl = fn.getMockImplementation() ?? (async () => undefined);
    fn.mockImplementation((...args: unknown[]) =>
      queryCounterMiddleware(
        {
          model: model as Prisma.ModelName,
          action: action as Prisma.PrismaAction,
          args: {},
          dataPath: [],
          runInTransaction: false,
        },
        async () => impl(...args),
      ),
    );
  };
  for (const [model, delegate] of Object.entries(delegates)) {
    for (const [action, fn] of Object.entries(delegate)) wrap(model, action, fn);
  }
  wrap('Tip', 'queryRaw', db.$queryRaw);
}

const tipRow = (i: number) => ({
  id: `tip_${i}`,
  txHash: `hash_${i}`,
  fromAddress: 'GFROM',
  toAddress: 'GTO',
  amountStroops: 10n,
  feeStroops: 0n,
  netAmountStroops: 10n,
  tokenCode: 'XLM',
  message: null,
  status: 'CONFIRMED',
  ledger: i,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
});

beforeEach(() => {
  vi.clearAllMocks();
  db.tip.findMany.mockResolvedValue(Array.from({ length: 21 }, (_, i) => tipRow(i)));
  db.tip.count.mockResolvedValue(5);
  db.tip.aggregate.mockResolvedValue({ _sum: { amountStroops: 500n } });
  db.user.findUnique.mockResolvedValue({
    id: 'u1',
    stellarAddress: 'GTO',
    username: 'alice',
    displayName: 'Alice',
    bio: null,
    imageUrl: null,
    avatarCid: null,
    xHandle: null,
    links: [],
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    creditScore: null,
  });
  db.user.findMany.mockResolvedValue([]);
  db.user.count.mockResolvedValue(10);
  db.subscription.count.mockResolvedValue(2);
  db.refund.count.mockResolvedValue(1);
  db.$queryRaw.mockImplementation(async (...call: unknown[]) => {
    const sql = Prisma.sql(call[0] as TemplateStringsArray, ...(call.slice(1) as Prisma.Sql[])).sql;
    return sql.includes('COUNT(*)')
      ? [{ count: 3n }]
      : [{ toAddress: 'GTO', total: 100n, reachedAtLedger: 1 }];
  });
  countEveryQuery();
});

describe('query budgets (issue #1924)', () => {
  it('tips list stays within its budget', async () => {
    await assertMaxQueryCount('tips list', BUDGET.tipsList, () =>
      getPaginatedTips({ limit: 20 } as Parameters<typeof getPaginatedTips>[0]),
    );
  });

  it('profile stays within its budget', async () => {
    await assertMaxQueryCount('profile', BUDGET.profile, () => getProfileByUsername('alice'));
  });

  it('leaderboard stays within its budget', async () => {
    await assertMaxQueryCount('leaderboard', BUDGET.leaderboard, () =>
      getLeaderboard('all', 10, 0),
    );
  });

  it('dashboard stats stay within their budget', async () => {
    await assertMaxQueryCount('dashboard', BUDGET.dashboard, () => getPlatformStats());
  });

  it('fails with the executed queries listed when a budget is exceeded', async () => {
    await expect(
      assertMaxQueryCount('profile', BUDGET.profile - 1, () => getProfileByUsername('alice')),
    ).rejects.toThrow(/Query budget exceeded for profile: 3 queries, budget is 2[\s\S]*User\.findUnique/);
  });

  it('catches an extra query added to a constant-size endpoint', async () => {
    await expect(
      assertMaxQueryCount('tips list', BUDGET.tipsList, async () => {
        await getPaginatedTips({ limit: 20 } as Parameters<typeof getPaginatedTips>[0]);
        await db.tip.count();
      }),
    ).rejects.toThrow(/Query budget exceeded for tips list: 2 queries, budget is 1/);
  });

  it('fails when the leaderboard hydrates users per row (N+1)', async () => {
    db.$queryRaw.mockImplementation(async (...call: unknown[]) => {
      const sql = Prisma.sql(call[0] as TemplateStringsArray, ...(call.slice(1) as Prisma.Sql[])).sql;
      return sql.includes('COUNT(*)')
        ? [{ count: 50n }]
        : Array.from({ length: 11 }, (_, i) => ({ toAddress: `G${i}`, total: 1n, reachedAtLedger: i }));
    });
    countEveryQuery();
    const run = assertMaxQueryCount('leaderboard', BUDGET.leaderboard, async () => {
      const page = await getLeaderboard('all', 10, 0);
      for (const entry of page.data) await db.user.findUnique({ where: { id: entry.userId } });
    });
    await expect(run).rejects.toThrow(/Query budget exceeded for leaderboard/);
  });
});
