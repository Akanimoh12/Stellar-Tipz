-- Weekly earnings digest email address and opt-out (issue #1909).
ALTER TABLE "NotificationPreference" ADD COLUMN IF NOT EXISTS "digestEmail" TEXT;
ALTER TABLE "NotificationPreference" ADD COLUMN IF NOT EXISTS "weeklyDigest" BOOLEAN NOT NULL DEFAULT true;
