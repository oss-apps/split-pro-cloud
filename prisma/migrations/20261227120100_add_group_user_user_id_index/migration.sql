-- Give up instead of queueing behind an unfinished write to "GroupUser": saves would queue behind this.
-- Reads neither hold it up nor wait for it.
SET lock_timeout = '2s';

-- "Which groups am I in?" read every membership: the key starts with "groupId".
--
-- A plain build blocks writes to the table (joining and leaving groups) while it runs; reads
-- carry on.
-- If it times out, run
-- `prisma migrate resolve --rolled-back 20261227120100_add_group_user_user_id_index`
-- and deploy again: the statement is safe to repeat.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "GroupUser_userId_idx" ON "GroupUser"("userId");
