# Focused hardening notes (#1884, #1885, #1886, #1892)

## #1884 — Origin-bound auth challenges

`POST /api/v1/auth/challenge` and `POST /api/v1/auth/verify` accept an optional
`origin` (body field or `Origin` header). The canonical origin is stored on the
`AuthChallenge` record and appended as an `Origin:` line in the message the
wallet signs (`buildSignedMessage`). Verification requires the same origin and
rejects mismatches with `Challenge origin mismatch`. Bare domains (`tipz.app`)
and absolute http(s) origins are accepted; paths/queries are rejected. Set
`AUTH_CHALLENGE_ALLOWED_ORIGINS` (comma-separated) to additionally restrict
which origins may request challenges. Challenges created before the migration
have a null origin and stay bound to the default `tipz.app` domain.

## #1885 — Failed-verification lockout

Failed signature verifications (and origin mismatches) are counted per Stellar
address in Redis. After `AUTH_MAX_FAILED_VERIFICATIONS` (default 5) the address
is locked for `AUTH_VERIFICATION_LOCKOUT_SECONDS` (default 900). Locked
addresses cannot request challenges or verify signatures and receive HTTP 429
with a `Retry-After` header and details `reason: SIGNATURE_FAILURE_LOCKOUT`.
The first successful verification clears both the counter and the lockout.

## #1886 — Salted API key hashing

New keys are generated as `tkz_<12 hex chars>` prefixes plus a 64-hex-char
secret. The database stores only `prefix`, a per-key random `salt`, and
`sha256(salt:secret)`; the full secret is returned once at creation/rotation.
List/get responses expose only `prefix`. Verification looks up by prefix and
compares hashes in constant time. Rotation preserves the old key's salt and
prefix in `previousSalt`/`previousPrefix` for the grace window. Pre-migration
rows (no salt/prefix) continue to verify via the legacy unsalted hash until
rotated.

## #1892 — Tip listing filters

`GET /api/v1/tips`, `GET /api/v1/profiles/:username/tips` and
`GET /api/v1/users/me/tips/sent` accept `minAmount`/`maxAmount` (non-negative
integer stroops, strings) and `from`/`to` (ISO 8601 dates). `startDate` and
`endDate` remain supported as aliases; `from`/`to` take precedence. Ranges are
validated with zod — reversed ranges return HTTP 400. Filters combine with
address/token/cursor filters and pagination; composite indexes cover
`(amountStroops, createdAt)` and per-direction variants.
