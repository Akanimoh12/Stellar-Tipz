-- CreateEnum
CREATE TYPE "WithdrawalStep" AS ENUM ('REQUESTED', 'SUBMITTED', 'CONFIRMED', 'FAILED');

-- CreateTable
CREATE TABLE "WithdrawalStatusEvent" (
    "id" TEXT NOT NULL,
    "withdrawalId" TEXT NOT NULL,
    "step" "WithdrawalStep" NOT NULL,
    "txHash" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WithdrawalStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WithdrawalStatusEvent_withdrawalId_createdAt_idx" ON "WithdrawalStatusEvent"("withdrawalId", "createdAt");
