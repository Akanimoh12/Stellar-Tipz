import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRedis } from '../../common/testing/fakeRedis.js';

const {
  mockTipCount,
  mockTipAggregate,
  mockUserCount,
  fake,
} = vi.hoisted(() => ({
  mockTipCount: vi.fn(),
  mockTipAggregate: vi.fn(),
  mockUserCount: vi.fn(),
  fake: { current: null as unknown },
}));

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    tip: { count: mockTipCount, aggregate: mockTipAggregate },
    user: { count: mockUserCount },
  },
}));

vi.mock('../../db/redis.js', () => ({
  get redis() {
    return fake.current;
  },
}));

import { cacheSetSWR, RELEASE_LOCK_SCRIPT } from '../../common/utils/cache.js';
import { config } from '../../config/index.js';
import {
  getPlatformStats,
  computePlatformStats,
  PLATFORM_STATS_CACHE_KEY,
  PLATFORM_STATS_STALE_SECONDS,
} from './stats.service.js';

let redis: FakeRedis;

function statsPayload(totalTips: number) {
  return {
    totalTips,
    totalVolumeStroops: '1',
    creatorCount: 1,
    activity24h: { tips: 1, volumeStroops: '1' },
    generatedAt: new Date().toISOString(),
    stale: false,
  };
}

describe('getPlatformStats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    redis = new FakeRedis();
    redis.defineScript(RELEASE_LOCK_SCRIPT, ([key], [token], r) =>
      r.peek(key) === token ? r.remove(key) : 0,
    );
    fake.current = redis;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns computed stats when the source is available', async () => {
    mockTipCount.mockResolvedValueOnce(100).mockResolvedValueOnce(10);
    mockTipAggregate
      .mockResolvedValueOnce({ _sum: { amountStroops: BigInt(5_000) } })
      .mockResolvedValueOnce({ _sum: { amountStroops: BigInt(500) } });
    mockUserCount.mockResolvedValue(42);

    const res = await getPlatformStats();
    expect(res.stale).toBe(false);
    expect(res.totalTips).toBe(100);
    expect(res.totalVolumeStroops).toBe('5000');
    expect(res.creatorCount).toBe(42);
    expect(res.activity24h).toEqual({ tips: 10, volumeStroops: '500' });
  });

  it('returns nulls with stale flag when the source is unavailable', async () => {
    mockTipCount.mockRejectedValue(new Error('db down'));
    const res = await getPlatformStats();
    expect(res.stale).toBe(true);
    expect(res.totalTips).toBeNull();
    expect(res.creatorCount).toBeNull();
    expect(res.activity24h.tips).toBeNull();
  });

  it('serves from cache without hitting the database', async () => {
    await cacheSetSWR(PLATFORM_STATS_CACHE_KEY, statsPayload(1), 60, PLATFORM_STATS_STALE_SECONDS);
    const res = await getPlatformStats();
    expect(mockTipCount).not.toHaveBeenCalled();
    expect(res.totalTips).toBe(1);
  });

  it('serves expired stats while a single background refresh recomputes them (issue #1926)', async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['Date'] });
    await cacheSetSWR(PLATFORM_STATS_CACHE_KEY, statsPayload(1), 60, PLATFORM_STATS_STALE_SECONDS);
    vi.setSystemTime(1_700_000_000_000 + 61_000); // expired, inside the stale window

    mockTipCount.mockResolvedValue(9);
    mockTipAggregate.mockResolvedValue({ _sum: { amountStroops: BigInt(9) } });
    mockUserCount.mockResolvedValue(9);

    const burst = await Promise.all(Array.from({ length: 20 }, () => getPlatformStats()));
    expect(burst.every((res) => res.totalTips === 1)).toBe(true);

    await vi.waitFor(async () => expect(await redis.get(`${PLATFORM_STATS_CACHE_KEY}:revalidate`)).toBeNull());
    // One recompute = 2 tip counts, regardless of how many requests saw the stale entry.
    expect(mockTipCount).toHaveBeenCalledTimes(2);
    expect((await getPlatformStats()).totalTips).toBe(9);
  });

  it('caches computed stats for the configured TTL plus the stale window', async () => {
    mockTipCount.mockResolvedValue(1);
    mockTipAggregate.mockResolvedValue({ _sum: { amountStroops: BigInt(1) } });
    mockUserCount.mockResolvedValue(1);

    await getPlatformStats();

    const ttlMs = await redis.pttl(PLATFORM_STATS_CACHE_KEY);
    expect(ttlMs).toBeGreaterThan((config.platformStats.cacheTtlSeconds + PLATFORM_STATS_STALE_SECONDS - 1) * 1000);
  });

  it('computePlatformStats aggregates correctly', async () => {
    mockTipCount.mockResolvedValueOnce(7).mockResolvedValueOnce(3);
    mockTipAggregate
      .mockResolvedValueOnce({ _sum: { amountStroops: BigInt(100) } })
      .mockResolvedValueOnce({ _sum: { amountStroops: BigInt(40) } });
    mockUserCount.mockResolvedValue(5);
    const stats = await computePlatformStats();
    expect(stats).toMatchObject({
      totalTips: 7,
      totalVolumeStroops: '100',
      creatorCount: 5,
      activity24h: { tips: 3, volumeStroops: '40' },
      stale: false,
    });
  });
});
