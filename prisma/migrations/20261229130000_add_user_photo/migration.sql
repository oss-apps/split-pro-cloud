-- Fail fast rather than queue every query on "User" behind this migration while the table is busy
SET lock_timeout = '5s';

-- Only changes the catalog, so it is instant. If it times out, run
-- `prisma migrate resolve --rolled-back 20261229130000_add_user_photo` and deploy again.
-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "photo" TEXT;
