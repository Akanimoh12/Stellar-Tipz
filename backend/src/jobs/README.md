# Background Jobs & Workers

This directory contains the background processing architecture for the Stellar Tipz real-time off-chain backend. We use [BullMQ](https://docs.bullmq.io/) backed by **Redis** to reliably manage job queues, schedules, and retries.

## Directory Structure
- `index.ts`: The central export point for all configured queues and workers.
- `main.ts`: Bootstraps all workers and registers them for graceful shutdown.
- `queueFactory.ts`: Creates lazy singleton queue instances.
- `scheduler.ts`: Manages repeatable (cron) job scheduling.
- `deadLetter.ts`: Persists jobs exhausted all retries for inspection.
- `webhookDelivery.ts`: Manages the `webhook-delivery` queue, which safely dispatches HTTP POST webhooks to external clients with automatic HMAC signing, timeout handling, and exponential backoff on transient failures.
- `*Queue.ts`: Queue accessor files for each worker (e.g., `creditRecompute.queue.ts`).
- `*Worker.ts`: Worker implementations and job handlers (e.g., `creditRecompute.worker.ts`).

## 1. Queues
Queues are responsible for holding jobs until they are processed. They are initialized utilizing the shared Redis connection located in `src/db/redis.ts`.

### Best Practices for Queues:
- **Idempotency:** Queue jobs created through `getQueue()` default to three attempts with exponential backoff. Use deterministic job IDs for externally triggered work (see `jobIdempotencyKey()` in `progress.ts`) and pass scalar IDs or pure JSON payloads.
- **Progress:** Long-running handlers can call `reportJobProgress(job, { completed, total, message })`; BullMQ stores the latest progress on the job and the shared logger emits each update.
- **Overlap protection:** Repeatable schedule names use stable job IDs and schedule helpers default to a single concurrent execution. Keep scheduled handlers safe to retry because a worker can still restart after performing an external side effect.

## 2. Workers
Workers actively listen to Queues and process jobs as they arrive.
In a production environment, you may scale workers independently of the main API server to increase throughput.

### How to Run Workers Locally
For local development, workers are instantiated directly in the application runtime via `src/jobs/index.ts` alongside the Express API server. 

When you start the local dev server, the workers will automatically begin processing:
```bash
npm run dev
```
*(Make sure your local Redis instance is running via `docker compose up -d redis`)*

### Error Handling
Workers should **throw** an Error whenever a job fails due to a transient external factor. Throwing an error natively leverages BullMQ's automatic retry logic. The webhook worker classifies permanent non-429 4xx responses and throws BullMQ's `UnrecoverableError` so they do not consume the remaining retry budget; 429, 5xx, network failures, and timeouts remain retryable.
Listen for the `failed` event on your worker to log issues via the shared `logger`.

### Dead Letter Jobs
Jobs that exhaust all of their BullMQ retry attempts are automatically persisted to the `DeadLetterJob` model by `attachDeadLetterHandler()`, so they remain inspectable after BullMQ prunes them from Redis. Every worker calls this handler, including the notification digest and webhook workers.

Query dead-lettered jobs:
```typescript
import { listDeadLetterJobs } from '../../jobs/index.js';

const failed = await listDeadLetterJobs({ queue: 'x-metrics-refresh' });
failed.forEach(job => {
  console.log(`${job.queue} / ${job.jobName} failed: ${job.failedReason}`);
});
```

#### Admin API (issue #1928)

Admin-only endpoints (access token with the `admin` role) to inspect, retry and clean up dead jobs:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/admin/jobs/dead-letter` | List, newest failure first. Filters: `queue`, `jobName`, `from`, `to` (ISO dates, on `failedAt`), `limit` (1–100, default 50), `offset` |
| `POST /api/v1/admin/jobs/dead-letter/:id/requeue` | Requeue one job → `202 { data: { id, queue, jobName, jobId } }` |
| `POST /api/v1/admin/jobs/dead-letter/requeue` | Body `{ "queue": "<name>" }`: requeue every dead job of that queue, oldest first, up to 1,000 per call → `202 { data: { queue, requeued, remaining } }` |
| `DELETE /api/v1/admin/jobs/dead-letter?olderThanDays=N[&queue=<name>]` | Delete dead jobs that failed more than `N` days ago (`N` ≥ 1) → `200 { data: { purged, cutoff } }` |

- A requeued job goes back on its original queue with its original name and data and a fresh set of
  retry attempts, and its dead-letter row is removed. If it fails again it is dead-lettered again as a new row.
- Requeued jobs use the BullMQ id `dlq-requeue-<deadLetterId>`, so requeuing the same row twice runs it once.
- "Requeue all" only moves rows that existed when the call started, so a job that fails straight away is not
  requeued in a loop. Call it again while `remaining` is above zero.
- `webhook-delivery` rows are refused (`400`): they are dead-lettered with sanitized data (no URL, payload or
  secret) and could only fail again. Use the webhook replay endpoint instead (see `docs/WEBHOOKS.md`).
- Requeue and purge write an audit entry (`dead_letter:requeue`, `dead_letter:requeue_queue`,
  `dead_letter:purge`) with the operator, input and outcome; listing is audited as `admin.dead_letter.list`.

### Queue depth and age metrics
The jobs process exports, per queue, `tipz_queue_waiting_jobs` and `tipz_queue_oldest_waiting_job_age_seconds`
(see `collectQueueDepthMetrics` in `queueFactory.ts`). Queues in `CRITICAL_QUEUES` (`subscription-charge`, `payout`,
`financial-reconciliation`) alert when their oldest waiting job is older than 10 minutes. Runbook:
[`docs/runbooks/queue-backlog.md`](../../../docs/runbooks/queue-backlog.md).

## 3. Schedules (Cron Jobs)
Scheduled or recurring tasks (e.g., daily cleanup, stale tip sweeps) can be implemented using BullMQ's [Repeatable Jobs](https://docs.bullmq.io/guide/jobs/repeatable).
To schedule a recurring job, use the `repeat` option when adding it to the queue:
```typescript
await myQueue.add(
  'daily-cleanup',
  { },
  { repeat: { pattern: '0 0 * * *' } } // Every midnight
);
```

### Start-time jitter and schedule reference

Cron ticks that all land on `:00` spike DB and RPC load, so `scheduleRepeatable()` delays every
tick by a per-job offset (BullMQ `repeat.offset`). The offset is resolved in this order:

1. `offsetMs` passed to `scheduleRepeatable()`;
2. `JOB_SCHEDULE_OFFSETS_SECONDS`, a JSON map such as `{"subscription-charge:charge": 30}`
   keyed `<queue>:<job>`;
3. a stable hash of `<queue>:<job>` in `[0, JOB_SCHEDULE_JITTER_SECONDS)` (default 60s, `0` disables).

The same job always gets the same offset, and the offset is part of the repeat job id, so changing it
replaces the old registration on the next boot. Keep every offset below the job's cron interval.
Set `JOB_SCHEDULE_JITTER_SECONDS` higher (up to 3600) to spread hourly jobs across the hour.

| Queue / job | Cron (default) | Env var |
| --- | --- | --- |
| `subscription-charge:charge` | `0 * * * *` | `SUBSCRIPTION_CHARGE_CRON` |
| `credit-recompute` | `0 */6 * * *` | `CREDIT_RECOMPUTE_CRON` |
| `analytics-daily` (daily / tipper rollup) | `5 0 * * *` / `*/10 * * * *` | `ANALYTICS_DAILY_CRON` / `ANALYTICS_TIPPER_ROLLUP_CRON` |
| `leaderboard-snapshot` | `15 0 * * *` | `LEADERBOARD_SNAPSHOT_CRON` |
| `x-metrics-refresh` | `30 0 * * *` | `X_METRICS_REFRESH_CRON` |
| `discovery` | `*/15 * * * *` | `DISCOVERY_SCHEDULE_CRON` |
| `platform-stats` | `*/10 * * * *` | `PLATFORM_STATS_SCHEDULE_CRON` |
| `payout` | `*/30 * * * *` | `PAYOUT_SCHEDULE_CRON` |
| `retention` | `0 3 * * *` | `RETENTION_PRUNE_CRON` |
| `auth-challenge-cleanup` | `*/5 * * * *` | `AUTH_CHALLENGE_CLEANUP_CRON` |
| `financial-reconciliation:daily` | `30 1 * * *` | (fixed) |
| `treasury-monitor:reconcile` | config `treasury.monitorCron` | (see config) |
| notification digest | `0 9 * * 1` (UTC) | `WEEKLY_DIGEST_CRON` |

The notification digest registers its own repeat job outside `scheduleRepeatable()`, so it is not jittered.

## Subscription charge dunning

### Idempotency per billing period

Before submitting, the worker reserves a `SubscriptionCharge` ledger row keyed by
the unique pair `(subscriptionId, periodStart)` (`periodStart` is the due
`nextChargeAt`). A retried job (after a crash, an expired claim, or a BullMQ
retry) therefore cannot charge the same period twice:

- `SUCCEEDED` row: the period is skipped.
- `PENDING` row: a previous attempt has an unknown outcome, so it is skipped
  rather than risking a double charge. Reconcile stuck rows manually.
- `FAILED` row: reopened atomically so dunning retries can charge again.

The subscription sweep submits the real on-chain
`execute_due_subscription(subscriber, creator)` operation. It never creates a
synthetic confirmed tip; indexed contract events remain the source of truth for
on-chain activity. A submitted transaction is successful only after RPC
confirmation reports final `SUCCESS`; pending and duplicate submissions are
polled by hash for up to 60 seconds, while timeout or final failure enters the
normal dunning path.

For each billing cycle, the initial attempt happens when `nextChargeAt` is due.
Retryable failures enter `PAST_DUE` and use persisted retry times anchored to
`dunningStartedAt`:

- failure 1: retry on day 1;
- failure 2: retry on day 3;
- failure 3: retry on day 7;
- failure 4 (the day-7 retry): transition to `FAILED` with no further retry.

`ACTIVE` means normal recurring billing, `PAST_DUE` means a recoverable charge
is waiting for a retry, and `FAILED` is terminal and is never selected by the
sweep. Permanent failures skip the schedule and transition directly to
`FAILED`.

Insufficient balance (contract code 14), a paused contract (7), rate limiting
(27), and network/RPC failures are retryable. Missing or revoked authorization
(3 or 17), invalid amount/configuration (13), and permanently unusable
subscription state are terminal. Unknown infrastructure and contract failures
default to the bounded retry schedule.

The subscriber receives `subscription_charge_failed` for every failed attempt.
The creator receives `subscription_failed` only on the terminal transition.
These operational notifications are not controlled by the unrelated
`subscriptionCharged` preference. Notification delivery failures are logged
after financial state is persisted.

On recovery, dunning fields are cleared, the subscription returns to `ACTIVE`,
and `nextChargeAt` advances by exactly one interval from its existing billing
anchor, matching the contract. A sweep performs at most one attempt per
subscription, so missed intervals are never processed in an in-memory catch-up
loop. A persisted, expiring claim prevents concurrent sweeps from submitting
the same selected attempt.
