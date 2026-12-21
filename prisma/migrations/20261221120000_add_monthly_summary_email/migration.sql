-- Monthly balance summary email: per-person email settings (no row = on; nothing is sent until
-- the `monthly_summary_enabled` AppMetadata switch is turned on) and the send log. Additive only:
-- two new tables and an enum, nothing existing changes.

-- CreateEnum
CREATE TYPE "MonthlySummaryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED', 'UNCERTAIN');

-- CreateTable
CREATE TABLE "EmailPreference" (
    "userId" INTEGER NOT NULL,
    "monthlySummary" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "MonthlySummaryEmail" (
    "month" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "MonthlySummaryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "responseCode" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "MonthlySummaryEmail_pkey" PRIMARY KEY ("month","userId")
);

-- CreateIndex
CREATE INDEX "MonthlySummaryEmail_month_status_idx" ON "MonthlySummaryEmail"("month", "status");

-- CreateIndex
CREATE INDEX "MonthlySummaryEmail_userId_idx" ON "MonthlySummaryEmail"("userId");

-- AddForeignKey
ALTER TABLE "EmailPreference" ADD CONSTRAINT "EmailPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlySummaryEmail" ADD CONSTRAINT "MonthlySummaryEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
