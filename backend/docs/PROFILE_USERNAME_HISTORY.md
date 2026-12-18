# Username history and redirects

When a profile changes its username, the previous value is written to
`UsernameHistory` with the change time and a `reservedUntil` timestamp 30 days
later. During that period no other active profile may claim the old value.

Requests to `GET /api/v1/profiles/by-username/:username` (and the deprecated
`/profiles/username/:username` alias) resolve an active historical value with
HTTP `301 Moved Permanently`. The `Location` header points to the current
username and the JSON body includes `data.redirected`, `data.fromUsername`,
`data.toUsername`, `data.changedAt`, and the full `data.redirectTo` profile.

After `reservedUntil`, the historical row no longer redirects or blocks a new
claim. Username changes should be applied through the profile service or the
indexer projection so the history record is created together with the rename.
