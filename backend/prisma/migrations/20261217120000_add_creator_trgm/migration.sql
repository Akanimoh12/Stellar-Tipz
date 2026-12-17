CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "User_username_trgm_idx"
  ON "User" USING GIN ("username" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "User_displayName_trgm_idx"
  ON "User" USING GIN ("displayName" gin_trgm_ops);
