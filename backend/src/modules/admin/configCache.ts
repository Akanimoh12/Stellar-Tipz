import { redis } from '../../db/redis.js';
import { logger } from '../../common/utils/logger.js';
import {
  getOrFill,
  recordCacheInvalidation,
  redisAvailable,
  withRedisTimeout,
} from '../../common/utils/cache.js';

/**
 * Redis cache for contract config reads (issue #1920). See docs/CACHING.md.
 *
 * Config reads simulate a contract call against the Soroban RPC, which is slow
 * and rate limited, yet the values change only when an admin changes them. Each
 * read is cached for {@link CONTRACT_CONFIG_CACHE_TTL_SECONDS}; the indexer's
 * admin-events projection invalidates every entry as soon as it sees a config
 * event, so changes are visible within one indexer poll instead of one TTL.
 *
 * Entries are namespaced by a generation counter. Invalidation is one `INCR`:
 * entries built under the old generation become unreachable at once, and a fill
 * that read the RPC before the change stores under the old generation, so it
 * can never resurface the previous config.
 */

/** How long a config read is served from cache when no config event arrives. */
export const CONTRACT_CONFIG_CACHE_TTL_SECONDS = 300;

/** Metric label for `cache_requests_total` / `cache_invalidations_total`. */
export const CONTRACT_CONFIG_CACHE = 'contract_config';

const NAMESPACE = 'contract-config';
const GENERATION_KEY = `${NAMESPACE}:gen`;

/** The cached config reads. Add a name here when caching another view function. */
export type ContractConfigRead = 'pending_fee_change';

/** Cached values are wrapped so a legitimate `null` result is cacheable too. */
interface CachedConfig<T> {
  value: T;
}

async function currentGeneration(): Promise<string> {
  if (!redisAvailable()) return '0';
  try {
    return (await withRedisTimeout(redis.get(GENERATION_KEY))) ?? '0';
  } catch (err) {
    logger.warn({ err }, 'Contract config cache generation read failed');
    return '0';
  }
}

/**
 * Returns the cached result of a contract config read, calling `fill` (the RPC
 * read) on a miss. Concurrent misses share one RPC call across instances. A
 * `fill` that throws is not cached, so a transient RPC failure is retried by
 * the next request instead of being served for the whole TTL.
 */
export async function getCachedContractConfig<T>(
  name: ContractConfigRead,
  fill: () => Promise<T>,
): Promise<T> {
  const generation = await currentGeneration();
  const entry = await getOrFill<CachedConfig<T>>({
    cache: CONTRACT_CONFIG_CACHE,
    key: `${NAMESPACE}:${generation}:${name}`,
    ttlSeconds: CONTRACT_CONFIG_CACHE_TTL_SECONDS,
    fill: async () => ({ value: await fill() }),
  });
  return entry.value;
}

/**
 * Drops every cached config read. Called by the indexer when it projects an
 * admin config event. Never throws: if Redis is unavailable the TTL still
 * bounds how long the old config is served.
 */
export async function invalidateContractConfigCache(): Promise<void> {
  if (!redisAvailable()) {
    logger.warn('Contract config cache invalidation skipped: Redis unavailable');
    return;
  }
  try {
    await withRedisTimeout(redis.incr(GENERATION_KEY));
    recordCacheInvalidation(CONTRACT_CONFIG_CACHE, 1);
  } catch (err) {
    logger.warn({ err }, 'Contract config cache invalidation failed');
  }
}
