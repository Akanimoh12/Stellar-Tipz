# Release checklist

Run this checklist for every production release.

## Before release

- [ ] Confirm the target version and update changelog/release notes.
- [ ] Run frontend and backend type checks, linting, and tests.
- [ ] Run contract tests and verify generated contract artifacts are current.
- [ ] Review dependency, secret, and security scan results.
- [ ] Confirm database migrations are reviewed and backward compatible.

## Deploy

- [ ] Create and push the release tag from the reviewed commit.
- [ ] Apply database migrations before enabling new application code.
- [ ] Verify environment variables, RPC endpoints, and contract IDs.
- [ ] Deploy the backend, workers, frontend, and contracts in the planned order.

## Verify and rollback

- [ ] Check health, metrics, logs, queue depth, and error rate.
- [ ] Smoke-test authentication, wallet connection, and a representative tip flow.
- [ ] If verification fails, stop the rollout and record the incident.
- [ ] Roll back application artifacts and revert migrations only with an approved recovery plan.
- [ ] Publish the release notes and deployment outcome.
