-- Allow deliveries that are not tied to a billing Subscription (integrator webhooks, test pings).
ALTER TABLE "WebhookDelivery" ALTER COLUMN "subscriptionId" DROP NOT NULL;

ALTER TABLE "WebhookDelivery" ADD COLUMN "webhookId" TEXT;
ALTER TABLE "WebhookDelivery" ADD COLUMN "event" TEXT;
ALTER TABLE "WebhookDelivery" ADD COLUMN "payload" JSONB;
ALTER TABLE "WebhookDelivery" ADD COLUMN "replayOfId" TEXT;
ALTER TABLE "WebhookDelivery" ADD COLUMN "latencyMs" INTEGER;

CREATE INDEX "WebhookDelivery_webhookId_idx" ON "WebhookDelivery"("webhookId");
CREATE INDEX "WebhookDelivery_replayOfId_idx" ON "WebhookDelivery"("replayOfId");

ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "WebhookSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_replayOfId_fkey" FOREIGN KEY ("replayOfId") REFERENCES "WebhookDelivery"("id") ON DELETE SET NULL ON UPDATE CASCADE;
