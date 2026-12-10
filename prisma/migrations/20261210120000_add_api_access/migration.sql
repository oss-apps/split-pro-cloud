-- Give up instead of queueing behind a long transaction on "Expense". Every statement is safe to
-- repeat: if it times out, run
-- `prisma migrate resolve --rolled-back 20261210120000_add_api_access` and deploy again.
SET lock_timeout = '5s';

-- Nullable columns without a default only change the catalog: no row is rewritten.
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "sourceName" TEXT;

DO $$
BEGIN
  CREATE TYPE "ApiScope" AS ENUM ('READ', 'WRITE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- New tables, without foreign keys to "User" (adding one would lock it).
CREATE TABLE IF NOT EXISTS "ApiKey" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scope" "ApiScope" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ApiKey_tokenHash_key" ON "ApiKey"("tokenHash");
CREATE INDEX IF NOT EXISTS "ApiKey_userId_idx" ON "ApiKey"("userId");

CREATE TABLE IF NOT EXISTS "ApiIdempotencyKey" (
    "userId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "response" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiIdempotencyKey_pkey" PRIMARY KEY ("userId", "key")
);

CREATE INDEX IF NOT EXISTS "ApiIdempotencyKey_expiresAt_idx" ON "ApiIdempotencyKey"("expiresAt");
