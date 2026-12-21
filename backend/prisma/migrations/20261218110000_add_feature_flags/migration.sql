-- Server-driven feature flags (issue #1927).
CREATE TABLE "FeatureFlag" (
  "key" TEXT NOT NULL,
  "description" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "rolloutPercentage" INTEGER NOT NULL DEFAULT 100,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "FeatureFlag_rolloutPercentage_check" CHECK ("rolloutPercentage" BETWEEN 0 AND 100)
);
