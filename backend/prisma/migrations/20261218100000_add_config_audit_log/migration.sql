-- CreateTable
CREATE TABLE "ConfigAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "ipAddress" TEXT,
    "reason" TEXT NOT NULL,
    "result" TEXT NOT NULL DEFAULT 'applied',
    "txHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfigAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConfigAuditLog_actorId_idx" ON "ConfigAuditLog"("actorId");

-- CreateIndex
CREATE INDEX "ConfigAuditLog_action_idx" ON "ConfigAuditLog"("action");

-- CreateIndex
CREATE INDEX "ConfigAuditLog_target_idx" ON "ConfigAuditLog"("target");

-- CreateIndex
CREATE INDEX "ConfigAuditLog_createdAt_idx" ON "ConfigAuditLog"("createdAt");
