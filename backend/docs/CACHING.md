# Result caching

Search (issue #1267), analytics (issue #1265) and contract config (issue #1920)
results are cached in Redis through one read-through helper, `getOrFill` in
`src/common/utils/cache.ts`. The leaderboard and platform stats use its
stale-while-revalidate variant, `getOrFillSWR` (issue #1926).

## Read path and stampede protection

1. **Hit** — the entry exists: return it.
2. **Miss** — concurrent misses for the same key on one instance share a single
   in-flight fill. Across instances, the filler takes a Redis lock
   (`SET <key>:lock <token> NX PX 5000`); everyone else polls the entry every
   25 ms and returns it as soon as it is stored. A popular query that expires
   under load therefore reaches the database **once**, not once per request.
3. The lock holder re-checks the entry (another instance may just have stored
   it), runs the query, stores the result, and releases the lock with a
   compare-and-delete. A crashed filler's lock expires by itself; waiters give up
   after 2 s and query directly, so the worst case is bounded latency.

Redis is never on the critical path: errors, timeouts (500 ms per operation) and
a disconnected client (ioredis queues commands indefinitely while reconnecting)
all degrade to querying the database directly.

## Search (`src/modules/search/search.cache.ts`)

| | |
|---|---|
| TTL | `SEARCH_CACHE_TTL_SECONDS` (default **60 s**) |
| Keys | `search:{search}:creators:<sha256(q, limit, offset, sort)>`, `search:{search}:trending:<sha256(limit, offset)>` |
| Invalidation | Profile create, update, deactivate/delete, reactivate |

- **No cross-query bleed.** Every parameter is part of the key *by name* (a
  hash of `{q, limit, offset, sort}`), so queries such as `a:20:0` never collide
  with a delimiter-joined key of another query. The query is normalized
  (trimmed, lower-cased) once and that same value is used for both the SQL and
  the key; whitespace-only queries are rejected (400).
- **Targeted invalidation.** Each cached query is recorded in a sorted set
  (scored by expiry). A profile write calls
  `invalidateCreatorSearch([oldUsername, oldDisplayName, newUsername, newDisplayName])`,
  which drops every page and sort order of each cached query that matches any of
  those names under the same `ILIKE '%q%'` rules as the SQL (including `%`/`_`
  wildcards). Unaffected queries stay cached. Trending lists every active creator,
  so any profile write clears it. Call sites: `profiles.service` (update,
  deactivate, reactivate), `privacy.service` (account deletion), the indexer's
  `profile_register` projection, and first wallet sign-in (`auth.service`,
  trending only).
- **No stale re-fill.** A fill reads a write epoch before querying and stores
  with a Lua compare-and-set on that epoch; every invalidation bumps it first.
  A fill that read the database before a profile write can therefore never
  re-cache the pre-write rows after the invalidation ran.
- Keys share the `{search}` hash tag so the multi-key scripts are Redis
  Cluster-safe.

## Analytics (`src/modules/analytics/analytics.cache.ts`)

| Scope | Endpoints | TTL | Explicit invalidation |
|---|---|---|---|
| `rollup` | `/analytics/daily`, `/summary`, `/active-users` | `ANALYTICS_ROLLUP_CACHE_TTL_SECONDS` (default **300 s**) | The daily rollup job rewriting a day (`computeDailyAnalytics`) |
| `platform` | `/analytics/volume`, `/top-tippers` | `ANALYTICS_CACHE_TTL_SECONDS` (default **60 s**) | The daily rollup job and the top-tippers rollup rebuild; otherwise the TTL bounds staleness (every tip changes these, so per-tip invalidation would defeat the cache) |
| `creator` | `/analytics/creators/:username` | `ANALYTICS_CACHE_TTL_SECONDS` (default **60 s**) | That creator's tip being confirmed (`confirmTip`), indexed (`projectTip`) or refunded (`projectRefund`) |

Entries are namespaced by a **generation** counter per scope (per creator for
`creator`). Invalidation is one `INCR`; entries built under the old generation
become unreachable at once and expire by TTL. A fill that read the database
before an invalidation stores under the old generation, so it can never
resurface. Keys hash every parameter; "default range" requests are keyed by the
absent parameters, not by a timestamp derived from `now`, so they are cacheable.

The queries behind these caches, and the rollups they read, are profiled in
[ANALYTICS_PERFORMANCE.md](./ANALYTICS_PERFORMANCE.md).

## Contract config (`src/modules/admin/configCache.ts`, issue #1920)

Contract config reads simulate a view call against the Soroban RPC, which is slow
and rate limited, yet the values change only when an admin changes them.

| | |
|---|---|
| Reads | `get_pending_fee_change` (`GET /admin/config/pending-fee-change`) |
| TTL | **5 minutes** (`CONTRACT_CONFIG_CACHE_TTL_SECONDS`) |
| Keys | `contract-config:<generation>:<read>` |
| Invalidation | The indexer's admin-events projection (`src/indexer/projections/admin.ts`) on `fee_updated`, `fee_propose`, `fee_apply`, `fee_cancel`, `fee_split`, `fee_collector`, `tip_min`, `withdraw_min`, `contract_paused`, `contract_unpaused` |

- **Changes visible within seconds.** The projection bumps the generation as soon
  as the indexer sees a config event, so the next read goes to the RPC; the TTL
  only bounds staleness if the invalidation itself is lost (Redis down).
- **No stale re-fill.** Entries are namespaced by the generation, like analytics:
  a read that hit the RPC before the change stores under the old generation, which
  is no longer read.
- **Failures are not cached.** "Nothing pending" (`null`) is cached; an RPC error
  is not, so the next request retries instead of serving the failure for 5 minutes.
- To cache another config read, add its name to `ContractConfigRead` and wrap the
  RPC call in `getCachedContractConfig(name, fill)`.

RPC calls saved = the `hit` rate of `cache="contract_config"` (see Metrics).

## Stale-while-revalidate (`getOrFillSWR`, issue #1926)

With a plain TTL, every request that arrives after expiry misses and waits for a
recompute. `getOrFillSWR` keeps each entry for `ttlSeconds + staleSeconds` and
stores when it stops being fresh:

1. **Fresh** — return it (`hit`).
2. **Stale** (past `ttlSeconds`, within `staleSeconds`) — return it at once
   (`stale`) and start a background refresh. Only the caller that wins
   `SET <key>:revalidate <token> NX PX 30000` recomputes; every other request,
   on every instance, keeps getting the stale value, so an expiry under load
   costs **one** recompute per key. A failed refresh is logged and counted; the
   stale value stays served until the stale window ends.
3. **Gone** (cold, or past the stale window) — a normal `getOrFill` miss with the
   stampede protection above.

Writers that precompute a value (the platform-stats job) store it with
`cacheSetSWR` so readers never see a cold key.

| Cache | Keys | Fresh | Stale window |
|---|---|---|---|
| `leaderboard` | `leaderboard:<window>:<limit>:offset:<n>` or `…:cursor:<sha256>` | 60 s | 300 s |
| `platform_stats` | `stats:platform` (also written by the platform-stats job) | `PLATFORM_STATS_CACHE_TTL_SECONDS` | 600 s |

## Metrics

`tipz_cache_requests_total{cache, result}` with `result` = `hit`, `miss` (this
request ran the query), `coalesced` (served by a fill another request ran) or
`stale` (served an expired entry while it is refreshed in the background), and
`tipz_cache_invalidations_total{cache}`. SWR refreshes are counted by
`tipz_cache_revalidations_total{cache, outcome}` with `outcome` = `refreshed` or
`failed`. Hit rate:

```promql
sum by (cache) (rate(tipz_cache_requests_total{result="hit"}[5m]))
  / sum by (cache) (rate(tipz_cache_requests_total[5m]))
```
