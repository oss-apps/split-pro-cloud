-- Give up instead of queueing behind a long transaction on "Expense", which would block every
-- query on it while waiting for the lock.
SET lock_timeout = '2s';

-- The groups list sorts groups by their latest expense, and read every expense of every group to
-- find it. This also covers lookups by "groupId" alone, so the old index is dropped later in its
-- own migration: dropping it here could deadlock with a save that has already read the table.
--
-- A plain build blocks writes to the table (adding, editing and deleting expenses) while it runs;
-- reads carry on.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120300_add_expense_group_id_created_at_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Expense_groupId_createdAt_idx" ON "Expense"("groupId", "createdAt");
