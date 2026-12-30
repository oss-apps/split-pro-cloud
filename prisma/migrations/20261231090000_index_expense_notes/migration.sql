-- Fail fast rather than queue queries behind this migration. Nothing has written notes yet, so the
-- table is empty and this is instant.
SET lock_timeout = '5s';

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ExpenseNote_expenseId_idx" ON "ExpenseNote"("expenseId");
