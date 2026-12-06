-- Give up instead of queueing behind a long transaction on "ExpenseParticipant", which would block
-- every query on it while waiting for the lock.
SET lock_timeout = '2s';

-- Expenses a user takes part in were found by reading every row of "ExpenseParticipant": the
-- friend page, its CSV export, the activity list and account deletion all filter it by "userId".
--
-- Not CONCURRENTLY: Prisma runs a migration file as one transaction, where CONCURRENTLY isn't
-- allowed next to the SET above. A plain build blocks writes to "ExpenseParticipant" (adding,
-- editing and deleting expenses) while it runs; reads carry on. It took about 0.1s on 863k rows.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261206120000_add_expense_participant_user_id_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ExpenseParticipant_userId_idx" ON "ExpenseParticipant"("userId");
