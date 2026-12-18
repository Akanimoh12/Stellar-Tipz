-- Preserve recently released usernames for redirects and a 30-day reservation.
CREATE TABLE "UsernameHistory" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reservedUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UsernameHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UsernameHistory_username_reservedUntil_idx"
    ON "UsernameHistory"("username", "reservedUntil");
CREATE INDEX "UsernameHistory_userId_changedAt_idx"
    ON "UsernameHistory"("userId", "changedAt");

ALTER TABLE "UsernameHistory"
    ADD CONSTRAINT "UsernameHistory_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
