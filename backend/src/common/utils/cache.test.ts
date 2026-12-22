import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRedis } from '../testing/fakeRedis.js';
import { registry } from '../observability/prometheus.js';

const { fake } = vi.hoisted(() => ({ fake: { current: null as unknown } }));

vi.mock('../../db/redis.js', () => ({
  get redis() {
    return fake.current;
  },
}));

const { getOrFill, getOrFillSWR, cacheSetSWR, RELEASE_LOCK_SCRIPT } = await import('./cache.js');

type Series = { labels: Record<string, string>; value: number };

async function lookups(cache: string): Promise<Record<string, number>> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === 'tipz_cache_requests_total');
  const out: Record<string, number> = {};
  for (const s of (metric?.values ?? []) as Series[]) {
    if (s.labels.cache === cache) out[s.labels.result] = s.value;
  }
  return out;
}

async function revalidations(cache: string): Promise<Record<string, number>> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === 'tipz_cache_revalidations_total');
  const out: Record<string, number> = {};
  for (const s of (metric?.values ?? []) as Series[]) {
    if (s.labels.cache === cache) out[s.labels.outcome] = s.value;
  }
  return out;
}

let redis: FakeRedis;

beforeEach(() => {
  redis = new FakeRedis();
  redis.defineScript(RELEASE_LOCK_SCRIPT, ([key], [token], r) =>
    r.peek(key) === token ? r.remove(key) : 0,
  );
  fake.current = redis;
  registry.resetMetrics();
});

describe('getOrFill', () => {
  it('fills on a miss, stores with the TTL, then serves hits without refilling', async () => {
    const fill = vi.fn().mockResolvedValue({ n: 1 });

    await expect(getOrFill({ cache: 't', key: 'k', ttlSeconds: 30, fill })).resolves.toEqual({ n: 1 });
    await expect(getOrFill({ cache: 't', key: 'k', ttlSeconds: 30, fill })).resolves.toEqual({ n: 1 });

    expect(fill).toHaveBeenCalledTimes(1);
    expect(await redis.pttl('k')).toBeGreaterThan(29_000);
    expect(await redis.get('k:lock')).toBeNull(); // lock released after the fill
    expect(await lookups('t')).toEqual({ miss: 1, hit: 1 });
  });

  it('runs the fill once for a burst of concurrent misses on one instance', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fill = vi.fn(async () => {
      await gate;
      return { rows: [1, 2, 3] };
    });

    const burst = Array.from({ length: 25 }, () =>
      getOrFill({ cache: 'burst', key: 'popular', ttlSeconds: 30, fill }),
    );
    release();
    const results = await Promise.all(burst);

    expect(fill).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.rows.length === 3)).toBe(true);
    expect(await lookups('burst')).toEqual({ miss: 1, coalesced: 24 });
  });

  it('waits for another instance holding the fill lock instead of querying too', async () => {
    await redis.set('shared:lock', 'other-instance', 'PX', 5_000, 'NX');
    setTimeout(() => void redis.set('shared', JSON.stringify({ from: 'other' }), 'EX', 30), 30);
    const fill = vi.fn().mockResolvedValue({ from: 'me' });

    const value = await getOrFill({ cache: 'x', key: 'shared', ttlSeconds: 30, fill, lockPollMs: 5 });

    expect(value).toEqual({ from: 'other' });
    expect(fill).not.toHaveBeenCalled();
    expect(await lookups('x')).toEqual({ coalesced: 1 });
  });

  it('computes the value itself once the wait budget runs out (crashed lock holder)', async () => {
    await redis.set('stuck:lock', 'dead-instance', 'PX', 5_000, 'NX');
    const fill = vi.fn().mockResolvedValue('fresh');

    const started = Date.now();
    const value = await getOrFill({
      cache: 'stuck',
      key: 'stuck',
      ttlSeconds: 30,
      fill,
      lockWaitMs: 40,
      lockPollMs: 5,
    });

    expect(value).toBe('fresh');
    expect(fill).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(1_000);
    // It never owned the lock, so it must not delete the other instance's lock.
    expect(await redis.get('stuck:lock')).toBe('dead-instance');
  });

  it('degrades to the fill when Redis is down', async () => {
    redis.failWith = new Error('ECONNREFUSED');
    const fill = vi.fn().mockResolvedValue(42);

    await expect(getOrFill({ cache: 'down', key: 'k', ttlSeconds: 30, fill })).resolves.toBe(42);
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('uses a custom store when one is provided', async () => {
    const store = vi.fn().mockResolvedValue(undefined);

    await getOrFill({ cache: 's', key: 'k', ttlSeconds: 30, fill: async () => ({ a: 1 }), store });

    expect(store).toHaveBeenCalledWith(JSON.stringify({ a: 1 }));
    expect(await redis.get('k')).toBeNull();
  });
});

describe('getOrFillSWR (issue #1926)', () => {
  const T0 = 1_700_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const swr = (fill: () => Promise<unknown>, cache = 'swr') =>
    getOrFillSWR({ cache, key: 'board', ttlSeconds: 60, staleSeconds: 300, fill });

  it('serves fresh entries as hits and keeps them in Redis for the TTL plus the stale window', async () => {
    const fill = vi.fn().mockResolvedValue({ v: 1 });

    expect(await swr(fill)).toEqual({ v: 1 });
    expect(await swr(fill)).toEqual({ v: 1 });

    expect(fill).toHaveBeenCalledTimes(1);
    expect(await redis.pttl('board')).toBeGreaterThan(359_000);
    expect(await lookups('swr')).toEqual({ miss: 1, hit: 1 });
  });

  it('serves the stale value at once and recomputes only once under load', async () => {
    const fill = vi.fn().mockResolvedValueOnce({ v: 1 });
    await swr(fill);
    vi.setSystemTime(T0 + 61_000); // past the TTL, inside the stale window

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fill.mockImplementationOnce(async () => {
      await gate;
      return { v: 2 };
    });

    // A burst of requests on the expired key: nobody waits on the recompute.
    const burst = await Promise.all(Array.from({ length: 50 }, () => swr(fill)));
    expect(burst.every((value) => (value as { v: number }).v === 1)).toBe(true);

    release();
    await vi.waitFor(async () => expect(await redis.get('board:revalidate')).toBeNull());
    expect(await swr(fill)).toEqual({ v: 2 });

    expect(fill).toHaveBeenCalledTimes(2); // initial fill + exactly one refresh
    expect(await redis.get('board:revalidate')).toBeNull(); // refresh lock released
    expect((await lookups('swr')).stale).toBe(50);
    expect(await revalidations('swr')).toEqual({ refreshed: 1 });
  });

  it('leaves the refresh to the instance holding the refresh lock', async () => {
    const fill = vi.fn().mockResolvedValueOnce({ v: 1 });
    await swr(fill);
    vi.setSystemTime(T0 + 61_000);
    await redis.set('board:revalidate', 'other-instance', 'PX', 30_000, 'NX');

    expect(await swr(fill)).toEqual({ v: 1 });
    await new Promise((resolve) => setImmediate(resolve));

    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('keeps serving the stale value when the background refresh fails', async () => {
    const fill = vi.fn().mockResolvedValueOnce({ v: 1 }).mockRejectedValueOnce(new Error('db down'));
    await swr(fill);
    vi.setSystemTime(T0 + 61_000);

    expect(await swr(fill)).toEqual({ v: 1 });
    await vi.waitFor(async () => expect(await redis.get('board:revalidate')).toBeNull());

    expect(await revalidations('swr')).toEqual({ failed: 1 });
    expect(fill).toHaveBeenCalledTimes(2);
  });

  it('fills synchronously once the entry has outlived the stale window', async () => {
    const fill = vi.fn().mockResolvedValueOnce({ v: 1 }).mockResolvedValueOnce({ v: 2 });
    redis.now = () => Date.now();
    await swr(fill);
    vi.setSystemTime(T0 + 361_000); // Redis has expired the entry

    expect(await swr(fill)).toEqual({ v: 2 });
    expect(await lookups('swr')).toEqual({ miss: 2 });
  });

  it('replaces a value written in the pre-SWR format', async () => {
    await redis.set('board', JSON.stringify({ legacy: true }), 'EX', 60);
    const fill = vi.fn().mockResolvedValue({ v: 1 });

    expect(await swr(fill)).toEqual({ v: 1 });
    expect(await swr(fill)).toEqual({ v: 1 });
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('reads entries precomputed with cacheSetSWR as fresh hits', async () => {
    await cacheSetSWR('board', { v: 9 }, 60, 300);
    const fill = vi.fn();

    expect(await swr(fill)).toEqual({ v: 9 });
    expect(fill).not.toHaveBeenCalled();
    expect(await lookups('swr')).toEqual({ hit: 1 });
  });

  it('degrades to the fill when Redis is down', async () => {
    redis.failWith = new Error('redis down');
    const fill = vi.fn().mockResolvedValue({ v: 1 });

    expect(await swr(fill)).toEqual({ v: 1 });
    expect(await swr(fill)).toEqual({ v: 1 });
    expect(fill).toHaveBeenCalledTimes(2);
  });
});
