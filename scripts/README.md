# Repository scripts

This directory contains repository-level tooling shared by CI, releases, documentation, contracts, and operations. Run commands from the repository root unless noted.

Application-specific tools stay with their application:
- `backend/scripts/`: backend-only utilities.
- `frontend-scaffold/scripts/`: frontend build and visual-report tools.
- `monitoring/checkly/scripts/`: Checkly browser checks.

Do not duplicate scripts across these locations. Keep one canonical implementation, expose it through the root `package.json` when appropriate, and document it here.

| Script | Purpose | Run |
| --- | --- | --- |
| `build-docs.sh` | Builds documentation output. | `npm run docs:build` |
| `check-canary-metrics.mjs` | Compares stable/canary Prometheus errors and latency; fails closed on missing metrics or regressions. | `node scripts/check-canary-metrics.mjs` |
| `check-canary-metrics.test.mjs` | Tests the canary metrics gate. | `node --test scripts/check-canary-metrics.test.mjs` |
| `check-coverage.mjs` | Enforces workspace coverage thresholds. | `node scripts/check-coverage.mjs backend` or `frontend-scaffold` |
| `check-env-example-parity.mjs` | Checks environment-variable documentation parity. | `node scripts/check-env-example-parity.mjs` |
| `check-migrations.mjs` | Detects unsafe SQL in a generated migration diff. | `node scripts/check-migrations.mjs` |
| `compare-load-baseline.mjs` | Compares k6 summary metrics with checked-in limits. | `npm run load:compare -- <summary.json> <baseline.json>` |
| `coverage-policy.mjs` | Shared coverage policy helpers used by the coverage check. | Imported by `check-coverage.mjs`; do not invoke directly. |
| `db-pool-load-test.js` | Exercises the backend database connection pool. | `k6 run scripts/db-pool-load-test.js` (requires backend DB configuration). |
| `deploy-testnet.sh` | Builds optionally, deploys, and initializes the Soroban contract on Testnet. | `bash scripts/deploy-testnet.sh --build --dry-run`; real deploy requires Stellar CLI and a deployer key. |
| `dev-environment.sh` | Manages the local Docker development environment. | `bash scripts/dev-environment.sh status` |
| `fund-account.sh` | Funds a Stellar Testnet account with Friendbot. | `bash scripts/fund-account.sh <PUBLIC_KEY>` |
| `generate-api-docs.ts` | Generates API reference documentation from OpenAPI. | `npm run docs:api-generate` |
| `generate-bindings.sh` | Generates TypeScript bindings for a deployed Soroban contract. | `bash scripts/generate-bindings.sh <CONTRACT_ID>` |
| `generate-contract-docs.ts` | Generates or checks contract documentation. | `npm run docs:contract-generate`; append `-- --check` to verify. |
| `generate-contract-spec.sh` | Builds the contract and writes its ABI/spec artifact. | `bash scripts/generate-contract-spec.sh` |
| `generate-sdk.sh` | Generates and builds the TypeScript SDK from the backend OpenAPI endpoint. | `npm run sdk:generate`; see [SDK generation](../docs/SDK_GENERATION.md). |
| `load-test.js` | k6 workload for API and Stellar RPC paths. | `npm run load:test` |
| `migration-safety.mjs` | Shared migration-safety helpers. | Used by migration checks and tests. |
| `migration-safety.test.mjs` | Tests migration-safety helpers. | `node --test scripts/migration-safety.test.mjs` |
| `run-cached-task.sh` | Runs a task using a content-addressed cache. | `bash scripts/run-cached-task.sh <name> <input-path>... -- <command> [args...]` |
| `validate-docs-links.ts` | Validates local Markdown links. | `npm run docs:validate-links` |
| `verify-contract-deployment.sh` | Checks deployed contract/network configuration. | `bash scripts/verify-contract-deployment.sh` (requires deployment variables). |
| `verify-deployment.ts` | Verifies a deployment against the configured Stellar network. | `npx tsx scripts/verify-deployment.ts` |
| `verify-doc-code-examples.ts` | Verifies executable examples in documentation. | `npx tsx scripts/verify-doc-code-examples.ts` |
| `verify-sdk-up-to-date.sh` | Compares a fresh OpenAPI document with the checked-in spec and checks the SDK build. | `npm run sdk:verify` |

## Canary metric configuration

`check-canary-metrics.mjs` requires `PROMETHEUS_URL`, `BASELINE_ERROR_QUERY`,
`CANARY_ERROR_QUERY`, `BASELINE_LATENCY_QUERY`, and `CANARY_LATENCY_QUERY`.
Optional variables are `PROMETHEUS_TOKEN`, `MAX_ERROR_RATE_INCREASE` (default
`0.01`), and `MAX_LATENCY_RATIO` (default `1.25`). Remote Prometheus URLs
must use HTTPS; HTTP is accepted only for localhost testing.

## Generated files and tests

Do not hand-edit generated SDK files. The SDK release workflow regenerates the
package and publishes only on an explicit SDK release tag or manual workflow
dispatch. Files ending in `.test.mjs` are tests, not separate runtime tools;
run them with Node's built-in test runner.
