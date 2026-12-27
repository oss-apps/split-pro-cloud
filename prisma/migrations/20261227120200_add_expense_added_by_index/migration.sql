-- Give up instead of queueing behind an unfinished write to "Expense": saves would queue behind this.
-- Reads neither hold it up nor wait for it.
SET lock_timeout = '2s';

-- The app asks who you last added expenses with on every launch, for its shortcuts.
--
-- A plain build blocks writes to the table (adding, editing and deleting expenses) while it runs;
-- reads carry on. The other index on "Expense" is its own migration, so saves get in between.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120200_add_expense_added_by_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Expense_addedBy_idx" ON "Expense"("addedBy");
