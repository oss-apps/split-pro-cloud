-- Give up instead of queueing behind a long query on "GroupBalance": dropping an index also blocks
-- reads, from when it starts waiting for the lock.
SET lock_timeout = '2s';

-- Replaced by "GroupBalance_userId_firendId_currency_idx".
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120400_drop_group_balance_currency_index`
-- and deploy again: the statement is safe to repeat.

-- DropIndex
DROP INDEX IF EXISTS "GroupBalance_currency_userId_firendId_idx";
