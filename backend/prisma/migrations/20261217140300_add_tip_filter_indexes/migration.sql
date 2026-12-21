-- Composite indexes for amount/date filtered tip listings (issue #1892).
CREATE INDEX IF NOT EXISTS "Tip_amountStroops_createdAt_idx"
  ON "Tip" ("amountStroops", "createdAt");
CREATE INDEX IF NOT EXISTS "Tip_toAddress_amountStroops_createdAt_idx"
  ON "Tip" ("toAddress", "amountStroops", "createdAt");
CREATE INDEX IF NOT EXISTS "Tip_fromAddress_amountStroops_createdAt_idx"
  ON "Tip" ("fromAddress", "amountStroops", "createdAt");
