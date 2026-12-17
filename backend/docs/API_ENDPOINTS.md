# Backend REST endpoints (additions)

All paths are relative to `API_BASE_PATH` (default `/api/v1`). Full spec: `/api/v1/docs`.

## `GET /tips/by-tx/:hash`
Look up a tip by its Stellar transaction hash (64 hex chars, case-insensitive).

- `200` → `{ indexed: true, status: "PENDING" | "CONFIRMED" | "FAILED", tip: {...} }`. A pending transaction returns `status: "PENDING"`. `tip.fromAddress` is `null` for anonymous tips.
- `400`: the hash is malformed.
- `404`: the tip is unknown or not yet indexed. `error.details` is `{ txHash, indexed: false }`. Clients can retry later.

## `GET /creators/:id/top-supporters?period=&limit=`
Lists supporters ranked by confirmed tip volume. `period` is `WEEKLY`, `MONTHLY` or `ALL_TIME` (the default). `limit` runs from 1 to 100 (default 10).
Anonymous tips are grouped as separate entries with `anonymous: true`, `stellarAddress: null` and `displayName: "Anonymous"`. Responses are cached for 5 minutes.

## `GET /withdrawals/:id/timeline` (auth: owner or admin)
Returns every status transition in order: `requested` (PENDING), `submitted` (PROCESSING), `confirmed` (COMPLETED) or `failed` (FAILED). Each entry includes its timestamp. `txHash` is included once the withdrawal is submitted.
Transitions are stored in `WithdrawalStatusEvent` by `transitionWithdrawal()`. Always change a withdrawal's status through that function.

## Profile ETags (`GET /profiles/:id`, `/profiles/username/:username`, `/profiles/address/:address`)
Responses carry a weak `ETag` derived from the profile id, its `updatedAt` and a representation version. Send it back in `If-None-Match` to get `304 Not Modified` while the profile is unchanged.
