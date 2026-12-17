-- CreateTable
CREATE TABLE "WithdrawalStatusEvent" (
    "id" TEXT NOT NULL,
    "withdrawalId" TEXT NOT NULL,
    "status" "WithdrawalStatus" NOT NULL,
    "txHash" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WithdrawalStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WithdrawalStatusEvent_withdrawalId_createdAt_idx" ON "WithdrawalStatusEvent"("withdrawalId", "createdAt");

-- AddForeignKey
ALTER TABLE "WithdrawalStatusEvent" ADD CONSTRAINT "WithdrawalStatusEvent_withdrawalId_fkey" FOREIGN KEY ("withdrawalId") REFERENCES "Withdrawal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
