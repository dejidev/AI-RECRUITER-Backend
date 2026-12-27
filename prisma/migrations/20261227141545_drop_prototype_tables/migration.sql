-- Milestone 4: the prototype's tables are dropped; each feature adds its own tables.
-- They held no rows on dev (checked 27 December 2026), and production was emptied on
-- 22 December 2026. Check production is still empty before deploying this there.

-- DropForeignKey
ALTER TABLE "Job" DROP CONSTRAINT "Job_ownerId_fkey";

-- DropForeignKey
ALTER TABLE "Application" DROP CONSTRAINT "Application_jobId_fkey";

-- DropTable
DROP TABLE "User";

-- DropTable
DROP TABLE "Job";

-- DropTable
DROP TABLE "Application";

-- DropEnum
DROP TYPE "ApplicationStatus";
