-- CreateEnum
CREATE TYPE "GroupVisibility" AS ENUM ('private', 'public');

-- AlterTable
ALTER TABLE "susu_groups"
  ADD COLUMN "description"     TEXT,
  ADD COLUMN "visibility"      "GroupVisibility" NOT NULL DEFAULT 'private',
  ADD COLUMN "joinDeadline"    TIMESTAMP(3);

-- Index for marketplace queries
CREATE INDEX "susu_groups_visibility_status_idx"
  ON "susu_groups" ("visibility", "status");
