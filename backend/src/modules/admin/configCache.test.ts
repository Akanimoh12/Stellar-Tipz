import { Account, Keypair, StrKey } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRedis } from '../../common/testing/fakeRedis.js';
import { registry } from '../../common/observability/prometheus.js';

const { fake, mockRpcCall } = vi.hoisted(() => ({
  fake: { current: null as unknown },
  mockRpcCall: vi.fn(),
}));

vi.mock('../../db/redis.js', () => ({
  get redis() {
    return fake.current;
  },
}));

vi.mock('../../common/stellar/rpcClient.js', () => ({ rpcCall: mockRpcCall }));

vi.mock('../../config/index.js', () => ({
  config: {
    stellar: {
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
      contractId: StrKey.encodeContract(Buffer.alloc(32, 7)),
      rpcUrl: 'https://rpc.invalid',
    },
  },
}));

const { RELEASE_LOCK_SCRIPT } = await import('../../common/utils/cache.js');
const {
  CONTRACT_CONFIG_CACHE_TTL_SECONDS,
  getCachedContractConfig,
  invalidateContractConfigCache,
} = await import('./configCache.js');
const { getPendingFeeChange } = await import('./config.service.js');

type Series = { labels: Record<string, string>; value: number };

async function metric(name: string, cache: string): Promise<Record<string, number>> {
  const found = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
  const out: Record<string, number> = {};
  for (const s of (found?.values ?? []) as Series[]) {
    if (s.labels.cache === cache) out[s.labels.result ?? 'total'] = s.value;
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
  mockRpcCall.mockReset();
});

describe('getCachedContractConfig (issue #1920)', () => {
  it('serves repeat reads from Redis with a 5 minute TTL and records hits', async () => {
    const fill = vi.fn().mockResolvedValue({ feeBps: 250 });

    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 250 });
    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 250 });

    expect(fill).toHaveBeenCalledTimes(1);
    expect(CONTRACT_CONFIG_CACHE_TTL_SECONDS).toBe(300);
    const key = redis.keys().find((k) => k.endsWith(':pending_fee_change'));
    expect(await redis.pttl(key!)).toBeGreaterThan(299_000);
    expect(await metric('tipz_cache_requests_total', 'contract_config')).toEqual({ miss: 1, hit: 1 });
  });

  it('caches a null result (nothing pending) instead of re-reading the RPC', async () => {
    const fill = vi.fn().mockResolvedValue(null);

    expect(await getCachedContractConfig('pending_fee_change', fill)).toBeNull();
    expect(await getCachedContractConfig('pending_fee_change', fill)).toBeNull();

    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed read', async () => {
    const fill = vi
      .fn()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValueOnce({ feeBps: 100 });

    await expect(getCachedContractConfig('pending_fee_change', fill)).rejects.toThrow('rpc down');
    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 100 });
    expect(fill).toHaveBeenCalledTimes(2);
  });

  it('makes a config change visible on the next read after invalidation', async () => {
    const fill = vi.fn().mockResolvedValueOnce({ feeBps: 100 }).mockResolvedValueOnce({ feeBps: 300 });

    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 100 });
    await invalidateContractConfigCache();
    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 300 });

    expect(fill).toHaveBeenCalledTimes(2);
    expect(await metric('tipz_cache_invalidations_total', 'contract_config')).toEqual({ total: 1 });
  });

  it('never resurfaces a read that started before an invalidation', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slowFill = vi.fn(async () => {
      await gate;
      return { feeBps: 100 }; // value read before the on-chain change
    });

    const inFlight = getCachedContractConfig('pending_fee_change', slowFill);
    await new Promise((resolve) => setImmediate(resolve));
    await invalidateContractConfigCache();
    release();
    await inFlight;

    const fresh = vi.fn().mockResolvedValue({ feeBps: 300 });
    expect(await getCachedContractConfig('pending_fee_change', fresh)).toEqual({ feeBps: 300 });
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('falls back to the RPC when Redis fails, and invalidation never throws', async () => {
    redis.failWith = new Error('redis down');
    const fill = vi.fn().mockResolvedValue({ feeBps: 100 });

    expect(await getCachedContractConfig('pending_fee_change', fill)).toEqual({ feeBps: 100 });
    await expect(invalidateContractConfigCache()).resolves.toBeUndefined();
  });
});

describe('getPendingFeeChange caching (issue #1920)', () => {
  const account = new Account(Keypair.random().publicKey(), '1');

  it('reads the RPC once and serves later calls from the cache', async () => {
    mockRpcCall
      .mockResolvedValueOnce(account) // getAccount
      .mockResolvedValueOnce({ error: 'no pending fee change' }); // simulateTransaction

    expect(await getPendingFeeChange()).toBeNull();
    expect(await getPendingFeeChange()).toBeNull();

    expect(mockRpcCall).toHaveBeenCalledTimes(2);
  });

  it('returns null on an RPC failure without caching it', async () => {
    mockRpcCall
      .mockRejectedValueOnce(new Error('rpc unavailable')) // getAccount fails
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ error: 'no pending fee change' });

    expect(await getPendingFeeChange()).toBeNull();
    expect(await getPendingFeeChange()).toBeNull();

    // The failure was retried on the second call rather than served from cache.
    expect(mockRpcCall).toHaveBeenCalledTimes(3);
  });

  it('re-reads the RPC after the indexer invalidates the cache', async () => {
    mockRpcCall.mockImplementation(async (operation: (server: unknown) => unknown) => {
      const server = {
        getAccount: async () => account,
        simulateTransaction: async () => ({ error: 'no pending fee change' }),
      };
      return operation(server);
    });

    await getPendingFeeChange();
    await getPendingFeeChange();
    expect(mockRpcCall).toHaveBeenCalledTimes(2);

    await invalidateContractConfigCache();
    await getPendingFeeChange();
    expect(mockRpcCall).toHaveBeenCalledTimes(4);
  });
});
