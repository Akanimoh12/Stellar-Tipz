-- Subscription charge idempotency ledger (issue #1930).
-- One row per (subscriptionId, periodStart) so a retried charge job cannot
-- submit a second on-chain charge for a billing period already attempted.
CREATE TYPE "SubscriptionChargeStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

CREATE TABLE "SubscriptionCharge" (
  "id" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "status" "SubscriptionChargeStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionCharge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionCharge_subscriptionId_periodStart_key"
  ON "SubscriptionCharge" ("subscriptionId", "periodStart");

ALTER TABLE "SubscriptionCharge"
  ADD CONSTRAINT "SubscriptionCharge_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
