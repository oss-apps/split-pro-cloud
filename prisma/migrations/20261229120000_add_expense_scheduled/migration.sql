-- Give up instead of queueing behind a long transaction, which would block every query on Expense
-- while waiting for its lock.
SET lock_timeout = '5s';

-- AlterTable: a constant default, so existing rows are not rewritten.
ALTER TABLE "Expense" ADD COLUMN     "scheduled" BOOLEAN NOT NULL DEFAULT false;
