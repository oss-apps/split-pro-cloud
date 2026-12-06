-- Give up instead of queueing behind a long transaction, which would block every query on
-- "Group" while waiting for its lock. If it times out, run
-- `prisma migrate resolve --rolled-back 20261207130000_add_group_archived_at` and deploy again:
-- every statement is safe to repeat.
SET lock_timeout = '5s';

-- Nullable columns without a default only change the catalog: no row is rewritten and nothing
-- is backfilled. Existing groups stay unarchived.
ALTER TABLE "Group" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Group" ADD COLUMN IF NOT EXISTS "archivedById" INTEGER;

-- NOT VALID skips checking existing rows (all NULL), so it takes no long lock.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'Group_archivedById_fkey' AND conrelid = '"Group"'::regclass
  ) THEN
    ALTER TABLE "Group" ADD CONSTRAINT "Group_archivedById_fkey" FOREIGN KEY ("archivedById")
      REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
  END IF;
END $$;
ALTER TABLE "Group" VALIDATE CONSTRAINT "Group_archivedById_fkey";
