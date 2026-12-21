# Feature flags API

Server-driven flags let the frontend (`frontend-scaffold/src/services/featureFlags.ts`)
toggle features without a redeploy. Point `initFlagService({ endpoint })` at `GET /v1/flags`.

## `GET /v1/flags`

Returns a flat `{ "<key>": boolean }` map evaluated for the caller:

- The user id comes from the access token when one is sent, otherwise from `?userId=`
  (the frontend flag service sends it for signed-out sessions).
- A flag is on when `enabled` is true **and** `sha256("<key>:<userId>") % 100 < rolloutPercentage`.
  Bucketing is stable per user and flag, and raising the percentage only adds users.
- Anonymous callers with no user id only receive flags at 100%.
- The response is `Cache-Control: private, max-age=60`.

## Admin CRUD (admin role)

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/v1/admin/flags` | |
| `POST` | `/v1/admin/flags` | `{ key, description?, enabled?=false, rolloutPercentage?=100 }` |
| `PATCH` | `/v1/admin/flags/:key` | any of `description`, `enabled`, `rolloutPercentage` |
| `DELETE` | `/v1/admin/flags/:key` | |

Keys are lowercase (`[a-z0-9][a-z0-9._-]*`). Every mutation writes an audit entry
(`admin.flags.create|update|delete`) with before/after values.

## Caching

Flag definitions (not per-user results) are cached in Redis under `flags:definitions` for
60 seconds, so evaluation costs no database query on a hit. Admin writes delete the key, so
a toggle takes effect on the next request server-side; clients see it within their own
60s cache window. If Redis is unavailable the service reads the database directly.
