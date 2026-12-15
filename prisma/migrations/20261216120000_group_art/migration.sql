-- Nullable until the background data migration reaches each existing group.
ALTER TABLE "Group"
  ADD COLUMN "artKey" TEXT,
  ADD COLUMN "artSource" TEXT,
  ADD CONSTRAINT "Group_artSource_check" CHECK ("artSource" IN ('user', 'keyword', 'jev', 'default'));
