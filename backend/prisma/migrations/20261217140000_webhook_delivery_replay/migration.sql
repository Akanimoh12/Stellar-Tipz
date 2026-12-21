-- Issue #1906: store the event envelope so a delivery can be replayed, and link replays to the original.
ALTER TABLE "WebhookDelivery" ADD COLUMN "event" TEXT;
ALTER TABLE "WebhookDelivery" ADD COLUMN "payload" JSONB;
ALTER TABLE "WebhookDelivery" ADD COLUMN "replayOfId" TEXT;

CREATE INDEX "WebhookDelivery_replayOfId_idx" ON "WebhookDelivery"("replayOfId");

ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_replayOfId_fkey"
  FOREIGN KEY ("replayOfId") REFERENCES "WebhookDelivery"("id") ON DELETE SET NULL ON UPDATE CASCADE;
