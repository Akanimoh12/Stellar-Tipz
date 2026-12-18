# Tip lookup, top supporters, withdrawal timeline and profile ETags

All paths are relative to `API_BASE_PATH` (default `/api/v1`). The full spec is at `/api/v1/docs`.

## `GET /tips/by-tx/:hash` (#1893)
Public lookup for the receipt page. `hash` must be 64 hex characters (case-insensitive).

- `200` → `{ data: { indexed: true, status, tip } }`. A pending transaction returns `status: "PENDING"`. For anonymous tips, `tip.fromAddress` is an empty string.
- `400`: the hash is malformed.
- `404`: the tip is unknown or not yet indexed. `error.details` is `{ txHash, indexed: false }`, so clients can retry.

## `GET /creators/:id/top-supporters?period=&limit=` (#1894)
Lists supporters ranked by confirmed tip volume. `period` is `WEEKLY`, `MONTHLY` or `ALL_TIME` (the default). `limit` runs from 1 to 100 (default 10).
Anonymous tips are grouped as separate entries with `anonymous: true`, `stellarAddress: null` and `displayName: "Anonymous"`.
Results are cached in Redis for 5 minutes (`tips:top-supporters:*`) and sent with `Cache-Control: public, max-age=300`.
`TipperRollup` ranks tippers across the whole platform, not per creator, so this endpoint sums the creator's tips directly.

## `GET /withdrawals/:id/timeline` (#1899, owner only)
Returns every transition in order, with timestamps: `requested` → `submitted` → `confirmed` | `failed`. `txHash` appears from `submitted` onwards.
Transitions are stored in `WithdrawalStatusEvent`. `submitWithdrawal` records `REQUESTED` and `SUBMITTED`. Code that settles a withdrawal must call `transitionWithdrawal(id, 'CONFIRMED' | 'FAILED')`, which updates the row and records the step atomically.
Withdrawals created before this change get steps derived from the withdrawal row itself.

## Profile ETags (#1896)
`GET /profiles/:id`, `/profiles/username/:username` and `/profiles/address/:address` return a weak `ETag` derived from the profile id, its `updatedAt` and `PROFILE_REPRESENTATION_VERSION` (in `src/common/utils/etag.ts`; bump it when the profile response shape changes).
Send the ETag back in `If-None-Match` to get `304 Not Modified` while the profile is unchanged.
