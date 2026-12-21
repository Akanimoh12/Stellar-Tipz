-- Creator social links (issue #1897). Stored as a JSON array of
-- { type, url } objects (max 5, https-only) validated at the API boundary.
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "links" JSONB NOT NULL DEFAULT '[]'::jsonb;
