# Environment Configuration

This file is auto-generated from the Zod schema in `backend/src/config/env.ts`. Keep it in sync when adding or modifying environment variables.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `NODE_ENV` | `enum<'development' \| 'test' \| 'production'>` | `development` | Node environment |
| `PORT` | `coerce.number` | `4000` | Server port |
| `API_BASE_PATH` | `string` | `/api/v1` | API base path |
| `CORS_ORIGIN` | `string` | `http://localhost:5173` | CORS origin |
| `DATABASE_URL` | `string` (URL) | — | Database connection URL |
| `REDIS_URL` | `string` (URL) | — | Redis connection URL |
| `JWT_SECRET` | `string` | — | JWT secret key (min 8 chars) |
| `JWT_EXPIRES_IN` | `durationString` | `15m` | Access token TTL |
| `REFRESH_TOKEN_EXPIRES_IN` | `durationString` | `7d` | Refresh token TTL |
| `AUTH_CHALLENGE_TTL_SECONDS` | `coerce.number` | `300` | Authentication challenge TTL in seconds |
| `STELLAR_NETWORK` | `enum<'TESTNET' \| 'FUTURENET' \| 'MAINNET'>` | `TESTNET` | Stellar network |
| `SOROBAN_RPC_URL` | `string` (URL) | — | Soroban RPC URL |
| `HORIZON_URL` | `string` (URL) | — | Horizon RPC URL |
| `NETWORK_PASSPHRASE` | `string` | — | Network passphrase |
| `CONTRACT_ID` | `string` (optional) | — | Contract ID |
| `INDEXER_POLL_INTERVAL_MS` | `coerce.number` | `5000` | Indexer poll interval in ms |
| `INDEXER_START_LEDGER` | `coerce.number` (optional) | — | Start ledger for indexer |
| `X_API_BEARER_TOKEN` | `string` (optional) | — | Twitter API bearer token |
| `X_API_BASE_URL` | `string` | `https://api.twitter.com/2` | Twitter API base URL |
| `IPFS_API_URL` | `string` (optional) | — | IPFS API URL |
| `IPFS_GATEWAY_URL` | `string` | `https://ipfs.io/ipfs/` | IPFS gateway URL |
| `REALTIME_PING_INTERVAL_MS` | `coerce.number` | `25000` | Real-time ping interval in ms |
| `REALTIME_PING_TIMEOUT_MS` | `coerce.number` | `20000` | Real-time ping timeout in ms |
| `REALTIME_REDIS_ADAPTER_ENABLED` | `string` | `false` | Whether Redis adapter is enabled |
| `LOG_LEVEL` | `string` | `info` | Log level |
| `SENTRY_DSN` | `string` (optional) | — | Sentry DSN |
