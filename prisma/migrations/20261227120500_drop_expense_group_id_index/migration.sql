-- Give up instead of queueing behind a long query on "Expense": dropping an index also blocks
-- reads, from when it starts waiting for the lock.
SET lock_timeout = '2s';

-- Replaced by "Expense_groupId_createdAt_idx".
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120500_drop_expense_group_id_index`
-- and deploy again: the statement is safe to repeat.

-- DropIndex
DROP INDEX IF EXISTS "Expense_groupId_idx";
