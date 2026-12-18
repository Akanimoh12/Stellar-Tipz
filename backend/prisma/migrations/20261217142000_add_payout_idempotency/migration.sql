-- Durable payout idempotency records (issue #1898).
-- The in-memory helper in payoutIdempotency.ts persists only for the life of a
-- single process. Multi-instance deployments must persist these records here
-- and enforce the unique `key` constraint atomically on first use.
CREATE TABLE IF NOT EXISTS "PayoutIdempotency" (
  "key" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'payout',
  "result" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  CONSTRAINT "PayoutIdempotency_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "PayoutIdempotency_expiresAt_idx"
  ON "PayoutIdempotency" ("expiresAt");
