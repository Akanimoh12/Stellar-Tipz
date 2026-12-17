# Runbook: ReconciliationMismatchAboveThreshold

**Severity:** page
**Source:** `backend/src/modules/reconciliation/financialReconciliation.ts`
**Rule:** `monitoring/alerts/reconciliation.rules.yml`

## What it means

The reconciliation job compares the total confirmed tip volume on-chain with
the total of `CONFIRMED` tips in the database. The absolute difference is
exported as `reconciliation_mismatch_stroops` on `GET /metrics`. The alert
fires when it stays above `reconciliation_mismatch_threshold_stroops` (set by
`RECONCILIATION_ALERT_THRESHOLD_STROOPS`, default `1000000000` = 100 XLM) for 5 minutes.

## Triage

1. Check the value: `reconciliation_mismatch_stroops` (1 XLM = 10,000,000 stroops).
2. Check the indexer is running and caught up: compare `IndexerCursor.lastLedger`
   with the latest ledger on Horizon. A stalled indexer is the most common cause
   (DB total below on-chain).
3. Look for unprocessed events in `DeadLetterEvent` (`status = 'pending'`).
4. Look for tips stuck in `PENDING` that are confirmed on-chain, or duplicate
   tips (DB total above on-chain).
5. Search logs for `reconciliation mismatch above threshold` for the exact totals.

## Remediation

- Indexer stalled: restart it; it resumes from `IndexerCursor`.
- Dead-letter events: fix the cause and replay them.
- Data corruption: do **not** edit balances by hand; escalate to the backend owner.

## Testing in staging

Seed a mismatch by inserting a `CONFIRMED` tip with a large `amountStroops` that
is not on-chain, or set `RECONCILIATION_ALERT_THRESHOLD_STROOPS=0` and run
reconciliation with any difference. Confirm the alert fires, then delete the seeded row.
