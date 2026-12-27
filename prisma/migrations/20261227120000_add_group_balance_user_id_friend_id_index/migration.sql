-- Give up instead of queueing behind an unfinished write to "GroupBalance": saves would queue behind this.
-- Reads neither hold it up nor wait for it.
SET lock_timeout = '2s';

-- The friend page splits a balance by group, looking rows up by "userId" and "firendId". The
-- index on ("currency", "userId", "firendId") starts with the currency, so every row was read.
-- With the currency last, this one serves both. The old one stays: dropping it would block reads.
--
-- A plain build blocks writes to the table while it runs; reads carry on.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120000_add_group_balance_user_id_friend_id_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GroupBalance_userId_firendId_currency_idx" ON "GroupBalance"("userId", "firendId", "currency");
