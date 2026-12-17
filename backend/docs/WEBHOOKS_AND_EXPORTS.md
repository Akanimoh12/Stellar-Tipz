# Webhooks, payout export and reconciliation alerts

## Webhook signatures

Every webhook request (real events, test pings and replays) is a `POST` with a JSON body:

```json
{ "id": "<delivery id>", "event": "ping", "createdAt": "2026-12-17T12:00:00.000Z", "data": { } }
```

Headers:

| Header | Value |
| --- | --- |
| `X-Tipz-Event` | event name |
| `X-Tipz-Delivery` | delivery id |
| `X-Tipz-Timestamp` | unix seconds |
| `X-Tipz-Signature` | `sha256=` + hex HMAC-SHA256 of `${timestamp}.${rawBody}` using the webhook secret |

Verify with a constant-time comparison and reject old timestamps (e.g. > 5 minutes).

## `POST /api/v1/webhooks/:id/test`

Auth: Bearer token; you must own the webhook (otherwise `404`). Sends a signed `ping` event and
records a delivery. Rate limit: 10/min per user.

```json
{ "data": { "deliveryId": "...", "delivered": true, "responseStatus": 200, "latencyMs": 84 } }
```

`responseStatus` is `null` and `error` is set when the endpoint could not be reached (10 s timeout).

## `POST /api/v1/webhooks/deliveries/:id/replay`

Auth: Bearer token; the delivery's webhook must be yours (otherwise `404`). Resends the original event
and payload as a **new** delivery whose `replayOfId` points to the original. Returns `201` with the same
shape as the test ping plus `replayOf`. Rate limit: 10/min per user (`429` beyond that).

## `GET /api/v1/payouts/export.csv?from=&to=`

Auth: Bearer token. Returns the caller's withdrawals with `createdAt` in `[from, to)` (both optional,
ISO dates) as a streamed CSV download (UTF-8 with BOM, CRLF line endings):

```
id,created_at,updated_at,status,amount_xlm,destination,tx_hash
```

Dates are ISO 8601 UTC; `amount_xlm` has exactly 7 decimals. Rows are read in pages of 500, so large
ranges do not load into memory.

## Reconciliation alert

`GET /metrics` exposes `reconciliation_mismatch_stroops` and
`reconciliation_mismatch_threshold_stroops` (from `RECONCILIATION_ALERT_THRESHOLD_STROOPS`).
Alert rule: `monitoring/alerts/reconciliation.rules.yml`. Runbook:
`docs/runbooks/reconciliation-mismatch.md`.
