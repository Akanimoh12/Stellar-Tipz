# Runbook: queue backlog (`CriticalQueueOldestJobTooOld`)

**Fires when:** the oldest *waiting* job in a critical BullMQ queue (`subscription-charge`,
`payout`, `financial-reconciliation`) is older than 10 minutes for 1 minute.
A healthy worker drains its queue within seconds, so this almost always means the worker
is stopped, crash-looping, or wedged.

## Metrics

Exported by the jobs process on its metrics port, refreshed every 15 seconds:

| Metric | Meaning |
| --- | --- |
| `tipz_queue_waiting_jobs{queue,critical}` | Jobs waiting for a worker |
| `tipz_queue_oldest_waiting_job_age_seconds{queue,critical}` | Age of the oldest waiting job (0 when empty) |

## Triage

1. Is the jobs process running? Check the deployment and its restarts (`jobs` / `npm run jobs`).
2. Look for worker errors in the jobs logs (`Worker error`, `Critical queue is stuck`).
3. Check Redis connectivity from the jobs process.
4. Restart the jobs process. Waiting jobs are persisted in Redis and resume on restart.
5. Confirm recovery: `tipz_queue_oldest_waiting_job_age_seconds` returns to `0`.

## Changing what counts as critical

Edit `CRITICAL_QUEUES` and `CRITICAL_QUEUE_MAX_WAIT_SECONDS` in `backend/src/jobs/queueFactory.ts`,
and keep the `600` threshold in `monitoring/prometheus/rules/queue-alerts.yml` in step.
Rule behaviour is covered by `monitoring/prometheus/tests/queue-alerts.test.yml`
(`promtool test rules`).
