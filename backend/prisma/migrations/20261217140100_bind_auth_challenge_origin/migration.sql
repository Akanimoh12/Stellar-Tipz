-- Bind auth challenges to the requesting origin (issue #1884).
-- NULL preserves legacy challenges created before origin binding; verification
-- treats them as bound to the default AUTH_DOMAIN.
ALTER TABLE "AuthChallenge" ADD COLUMN IF NOT EXISTS "origin" TEXT;

CREATE INDEX IF NOT EXISTS "AuthChallenge_stellarAddress_origin_idx"
  ON "AuthChallenge" ("stellarAddress", "origin");
