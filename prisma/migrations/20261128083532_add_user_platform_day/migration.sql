-- Fail fast rather than queue queries on "User" behind the foreign key's brief lock
SET lock_timeout = '5s';

-- Which platforms (iOS app, Android app, web) each user called the API from, one row per user,
-- platform and UTC day, for the admin stats. A new, empty table, so every statement is instant.
-- If it times out, run `prisma migrate resolve --rolled-back 20261128083532_add_user_platform_day`
-- and deploy again: every statement is safe to repeat.

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "ClientPlatform" AS ENUM ('IOS', 'ANDROID', 'WEB');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "UserPlatformDay" (
    "day" DATE NOT NULL,
    "platform" "ClientPlatform" NOT NULL,
    "userId" INTEGER NOT NULL,

    CONSTRAINT "UserPlatformDay_pkey" PRIMARY KEY ("day","platform","userId"),
    CONSTRAINT "UserPlatformDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserPlatformDay_userId_idx" ON "UserPlatformDay"("userId");
