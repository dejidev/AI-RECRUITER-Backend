-- Milestone 19: a job's life after the draft. When it went live, when it went to review,
-- staff's note when they send it back, what the scam check matched, and how it ended.

-- CreateEnum
CREATE TYPE "JobCloseReason" AS ENUM ('filled', 'cancelled');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "closeReason" "JobCloseReason",
ADD COLUMN     "closedAt" TIMESTAMPTZ(3),
ADD COLUMN     "flaggedPhrases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "publishedAt" TIMESTAMPTZ(3),
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMPTZ(3);

-- Each status has the fields it needs, and only then.
ALTER TABLE "Job" ADD CONSTRAINT "Job_lifecycle_check" CHECK (
    -- Waiting for review since a given moment, and only while waiting.
    ("status" = 'pending_review') = ("submittedAt" IS NOT NULL)
    -- Every job that has been live knows when it first went live.
    AND ("status" IN ('draft', 'pending_review') OR "publishedAt" IS NOT NULL)
    -- Every live job ends: it has a deadline.
    AND ("status" NOT IN ('published', 'paused') OR "deadline" IS NOT NULL)
    -- Closed and expired jobs know when; closed ones know why.
    AND (("status" IN ('closed', 'expired')) = ("closedAt" IS NOT NULL))
    AND (("status" = 'closed') = ("closeReason" IS NOT NULL))
    -- Staff's note is for a draft they sent back.
    AND ("reviewNote" IS NULL OR ("status" = 'draft' AND "reviewNote" = btrim("reviewNote") AND char_length("reviewNote") BETWEEN 1 AND 1000))
    AND text_list_ok("flaggedPhrases", 20, 100)
);

-- The staff review queue, oldest first.
CREATE INDEX "Job_review_queue_idx" ON "Job"("submittedAt") WHERE "status" = 'pending_review';

-- The worker's hourly search for live jobs past their deadline.
CREATE INDEX "Job_live_deadline_idx" ON "Job"("deadline") WHERE "status" IN ('published', 'paused');
