# OG image caching

`GET /og/creators/:name.png` serves a 1200x630 PNG for social crawlers.

- **HTTP:** `Cache-Control: public, max-age=3600, stale-while-revalidate=86400` plus a
  content `ETag` (conditional requests get `304`), so CDNs and crawlers reuse the image.
  The default fallback image uses the same headers.
- **Redis:** the rendered PNG is stored under `og:creator:<username>:<updatedAt-epoch-ms>`.
  The key embeds the profile version (`User.updatedAt`), so editing a profile
  immediately orphans the old image. The cache is checked before the credit and tip
  queries run, so a repeat request costs one profile lookup and no render.
- **Staleness:** the tip total shown on the image does not change `updatedAt`, so creator
  entries expire after `min(OG_CACHE_TTL_SECONDS, 3600)` seconds.

Config: `OG_CACHE_TTL_SECONDS` (default 86400), `OG_RENDER_TIMEOUT_MS` (default 5000).
