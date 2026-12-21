-- Notification preferences per person, kind and channel (no row = the default in code), and the
-- monthly summary email's send log. Additive only: new enums and tables, nothing existing changes.
-- Nothing is sent until the `monthly_summary_enabled` AppMetadata switch is turned on.

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('MONTHLY_SUMMARY');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'PUSH');

-- CreateEnum
CREATE TYPE "MonthlySummaryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED', 'UNCERTAIN');

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "userId" INTEGER NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId","kind","channel")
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
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlySummaryEmail" ADD CONSTRAINT "MonthlySummaryEmail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
