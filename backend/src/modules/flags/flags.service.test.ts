import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const { mockFindMany, mockFindUnique, mockCreate, mockUpdate, mockDelete, mockGetJSON, mockSetJSON, mockDel } =
  vi.hoisted(() => ({
    mockFindMany: vi.fn(),
    mockFindUnique: vi.fn(),
    mockCreate: vi.fn(),
    mockUpdate: vi.fn(),
    mockDelete: vi.fn(),
    mockGetJSON: vi.fn(),
    mockSetJSON: vi.fn(),
    mockDel: vi.fn(),
  }));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    featureFlag: {
      findMany: mockFindMany,
      findUnique: mockFindUnique,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  },
}));
vi.mock('../../common/utils/cache.js', () => ({
  cacheGetJSON: mockGetJSON,
  cacheSetJSON: mockSetJSON,
  cacheDelete: mockDel,
}));

import {
  FLAGS_CACHE_KEY,
  FLAGS_CACHE_TTL_SECONDS,
  createFlag,
  deleteFlag,
  evaluateFlagsForUser,
  isFlagEnabledForUser,
  rolloutBucket,
  updateFlag,
} from './flags.service.js';

const NOW = new Date('2026-12-18T00:00:00.000Z');
const row = (key: string, enabled: boolean, rolloutPercentage: number) => ({
  key,
  description: null,
  enabled,
  rolloutPercentage,
  createdAt: NOW,
  updatedAt: NOW,
});

describe('rollout evaluation', () => {
  it('buckets deterministically into [0, 100)', () => {
    const bucket = rolloutBucket('tips.new_flow', 'user-1');
    expect(bucket).toBe(rolloutBucket('tips.new_flow', 'user-1'));
    expect(bucket).toBeGreaterThanOrEqual(0);
    expect(bucket).toBeLessThan(100);
  });

  it('is off for everyone when disabled, regardless of percentage', () => {
    expect(isFlagEnabledForUser({ key: 'a', enabled: false, rolloutPercentage: 100 }, 'u')).toBe(false);
  });

  it('is on for everyone at 100% and off for everyone at 0%', () => {
    expect(isFlagEnabledForUser({ key: 'a', enabled: true, rolloutPercentage: 100 })).toBe(true);
    expect(isFlagEnabledForUser({ key: 'a', enabled: true, rolloutPercentage: 0 }, 'u')).toBe(false);
  });

  it('keeps anonymous callers out of partial rollouts', () => {
    expect(isFlagEnabledForUser({ key: 'a', enabled: true, rolloutPercentage: 50 })).toBe(false);
  });

  it('enables roughly the configured share of users', () => {
    const flag = { key: 'tips.new_flow', enabled: true, rolloutPercentage: 30 };
    const on = Array.from({ length: 2000 }, (_, i) => isFlagEnabledForUser(flag, `user-${i}`)).filter(Boolean).length;
    expect(on / 2000).toBeGreaterThan(0.25);
    expect(on / 2000).toBeLessThan(0.35);
  });

  it('only ever adds users as the percentage grows', () => {
    const users = Array.from({ length: 500 }, (_, i) => `user-${i}`);
    const at = (pct: number) =>
      new Set(users.filter((u) => isFlagEnabledForUser({ key: 'k', enabled: true, rolloutPercentage: pct }, u)));
    const small = at(10);
    const large = at(40);
    expect([...small].every((u) => large.has(u))).toBe(true);
  });
});

describe('evaluateFlagsForUser caching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetJSON.mockResolvedValue(null);
    mockSetJSON.mockResolvedValue(undefined);
    mockDel.mockResolvedValue(undefined);
  });

  it('loads from the database on a miss and caches the definitions for 60s', async () => {
    mockFindMany.mockResolvedValue([row('a', true, 100), row('b', false, 100)]);

    await expect(evaluateFlagsForUser('u1')).resolves.toEqual({ a: true, b: false });

    expect(mockSetJSON).toHaveBeenCalledWith(FLAGS_CACHE_KEY, expect.any(Array), FLAGS_CACHE_TTL_SECONDS);
    expect(FLAGS_CACHE_TTL_SECONDS).toBe(60);
  });

  it('serves from the cache without touching the database', async () => {
    mockGetJSON.mockResolvedValue([
      { ...row('a', true, 100), createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() },
    ]);

    await expect(evaluateFlagsForUser('u1')).resolves.toEqual({ a: true });
    expect(mockFindMany).not.toHaveBeenCalled();
  });

  it('evaluates the same cached definitions per user', async () => {
    mockFindMany.mockResolvedValue([row('beta', true, 50)]);
    const users = Array.from({ length: 200 }, (_, i) => `user-${i}`);
    const results = await Promise.all(users.map((u) => evaluateFlagsForUser(u)));
    const enabled = results.filter((r) => r.beta).length;

    expect(enabled).toBeGreaterThan(0);
    expect(enabled).toBeLessThan(200);
  });
});

describe('admin mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDel.mockResolvedValue(undefined);
  });

  it('invalidates the cache after create, update and delete so toggles apply immediately', async () => {
    mockCreate.mockResolvedValue(row('a', true, 100));
    mockFindUnique.mockResolvedValue(row('a', true, 100));
    mockUpdate.mockResolvedValue(row('a', false, 100));
    mockDelete.mockResolvedValue(row('a', false, 100));

    await createFlag({ key: 'a', enabled: true, rolloutPercentage: 100 });
    await updateFlag('a', { enabled: false });
    await deleteFlag('a');

    expect(mockDel).toHaveBeenCalledTimes(3);
    expect(mockDel).toHaveBeenCalledWith(FLAGS_CACHE_KEY);
  });

  it('maps a duplicate key to a conflict', async () => {
    mockCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    await expect(createFlag({ key: 'a', enabled: true, rolloutPercentage: 100 })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(mockDel).not.toHaveBeenCalled();
  });

  it('404s when updating or deleting an unknown flag', async () => {
    mockFindUnique.mockResolvedValue(null);
    await expect(updateFlag('nope', { enabled: true })).rejects.toMatchObject({ statusCode: 404 });
    await expect(deleteFlag('nope')).rejects.toMatchObject({ statusCode: 404 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
