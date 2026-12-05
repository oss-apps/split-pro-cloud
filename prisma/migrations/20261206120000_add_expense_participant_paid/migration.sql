-- ExpenseParticipant is the largest table. Give up instead of queueing behind a long transaction,
-- which would block every query on it while waiting for its lock.
-- If it times out, run `prisma migrate resolve --rolled-back 20261206120000_add_expense_participant_paid`
-- and deploy again: the statement is safe to repeat.
SET lock_timeout = '5s';

-- AlterTable: a nullable column without a default only changes the catalog, so no row is
-- rewritten and nothing is backfilled. Existing (single-payer) expenses keep NULL.
ALTER TABLE "ExpenseParticipant" ADD COLUMN IF NOT EXISTS "paid" INTEGER;
