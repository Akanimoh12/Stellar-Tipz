-- Track revoked X OAuth grants so refreshes stop retrying and users are asked to reconnect.
CREATE TYPE "XAccountStatus" AS ENUM ('CONNECTED', 'DISCONNECTED');

ALTER TABLE "XAccount"
    ADD COLUMN "status" "XAccountStatus" NOT NULL DEFAULT 'CONNECTED',
    ADD COLUMN "disconnectedAt" TIMESTAMP(3),
    ADD COLUMN "disconnectReason" TEXT;
