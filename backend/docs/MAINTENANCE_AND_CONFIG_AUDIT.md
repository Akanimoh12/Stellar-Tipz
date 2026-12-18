# Maintenance mode and config audit log

All endpoints are admin-only (`Authorization: Bearer <admin token>`) and live under
`/api/v1/admin/config`.

## Maintenance mode for writes (issue #1922)

During migrations, block writes while keeping reads up.

| Endpoint | Purpose |
| --- | --- |
| `GET /maintenance` | `{ "data": { "writesBlocked": boolean } }` |
| `PUT /maintenance` | Body `{ "enabled": boolean, "reason": string }`; toggles the flag |

The flag is the Redis key `maintenance:writes`, so every API instance honours a toggle immediately.

While enabled, every request that is not `GET`, `HEAD` or `OPTIONS` is answered by the
`maintenanceMode` middleware (`src/common/middleware/maintenanceMode.ts`) with:

```
503 Service Unavailable
Retry-After: 60
{ "error": { "code": "MAINTENANCE_MODE", "message": "...", "requestId": "..." } }
```

Always allowed, so operators can end the maintenance: `/health`, `/api/v1/auth/*` and
`/api/v1/admin/config/maintenance`.

If Redis is unreachable the middleware **fails open** (writes are allowed) rather than rejecting all traffic.
Every toggle writes a config audit entry; if that entry cannot be written the flag change is rolled back.

```bash
curl -X PUT $API/api/v1/admin/config/maintenance -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"enabled":true,"reason":"Database migration"}'
```

## Config audit log (issue #1923)

Every admin config mutation (fee, min tip, min withdrawal, pause/unpause, maintenance) writes a
`ConfigAuditLog` row with the actor, `before` and `after` values, client IP, `reason` and `result`.
The contract-config submit endpoints and `PUT /maintenance` **require** a `reason` (3–500 characters).
Failed attempts (`invalid_xdr`, `submission_error`, `network_rejected`) are audited too.

When the caller does not provide a `before` value it defaults to the `after` of the last recorded change to
the same target (null for the first change).

`GET /audit-logs` returns entries newest-first. Query parameters: `limit` (1–100, default 20), `offset`,
`action`, `actorId`, `target`, `from`, `to`.
