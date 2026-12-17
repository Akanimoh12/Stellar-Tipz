ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "category" TEXT;

CREATE INDEX IF NOT EXISTS "User_category_idx"
  ON "User" ("category") WHERE "category" IS NOT NULL;
