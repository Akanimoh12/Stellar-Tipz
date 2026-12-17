-- Salted hashing and prefix-only API key display (issue #1886).
-- Legacy rows keep NULL salt/prefix and are verified with the old unsalted
-- SHA-256 hash until they are rotated; no plaintext was ever stored.
ALTER TABLE "ApiKey" ADD COLUMN IF NOT EXISTS "salt" TEXT;
ALTER TABLE "ApiKey" ADD COLUMN IF NOT EXISTS "prefix" TEXT;
ALTER TABLE "ApiKey" ADD COLUMN IF NOT EXISTS "previousSalt" TEXT;
ALTER TABLE "ApiKey" ADD COLUMN IF NOT EXISTS "previousPrefix" TEXT;

CREATE INDEX IF NOT EXISTS "ApiKey_prefix_idx" ON "ApiKey" ("prefix");
CREATE INDEX IF NOT EXISTS "ApiKey_previousPrefix_idx" ON "ApiKey" ("previousPrefix");
