-- Give up instead of queueing behind an unfinished write to "Expense": saves would queue behind this.
-- Reads neither hold it up nor wait for it.
SET lock_timeout = '2s';

-- The groups list sorts groups by their latest expense, and read every expense of every group to
-- find it. This also covers lookups by "groupId" alone, but the old index stays: dropping it would
-- block reads.
--
-- A plain build blocks writes to the table (adding, editing and deleting expenses) while it runs;
-- reads carry on.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120300_add_expense_group_id_created_at_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Expense_groupId_createdAt_idx" ON "Expense"("groupId", "createdAt");
