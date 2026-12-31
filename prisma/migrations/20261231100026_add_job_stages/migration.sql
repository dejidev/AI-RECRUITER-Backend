-- Milestone 18: each job's own stages. A job starts with a copy of its account's pipeline
-- template, then changes them as it needs; the template never changes existing jobs.

-- CreateEnum
CREATE TYPE "StageType" AS ENUM ('applied', 'screening', 'shortlisted', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'withdrawn', 'other');

-- CreateEnum
CREATE TYPE "InterviewScheduling" AS ENUM ('fixed_time', 'pick_slot');

-- CreateTable
CREATE TABLE "JobStage" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "jobId" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "StageType" NOT NULL,
    "scheduling" "InterviewScheduling",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobStage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "JobStage_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 40),
    CONSTRAINT "JobStage_position_check" CHECK ("position" BETWEEN 0 AND 19),
    -- Interview stages say how they're scheduled; no other stage does.
    CONSTRAINT "JobStage_scheduling_check" CHECK (("type" = 'interview') = ("scheduling" IS NOT NULL)),
    -- Checked at the end of the transaction, so stages can swap places. Also the index for a
    -- job's stages.
    CONSTRAINT "JobStage_jobId_position_key" UNIQUE ("jobId", "position") DEFERRABLE INITIALLY DEFERRED
);

-- Names are unique within a job in any case.
CREATE UNIQUE INDEX "JobStage_jobId_name_key" ON "JobStage"("jobId", lower("name"));

-- AddForeignKey
ALTER TABLE "JobStage" ADD CONSTRAINT "JobStage_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A stage's type never changes: seekers' statuses and reports depend on it.
CREATE FUNCTION "JobStage_keep_type"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."type" <> OLD."type" OR NEW."jobId" <> OLD."jobId" THEN
        RAISE EXCEPTION 'A stage''s type and job never change: add a stage and delete the old one'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'JobStage_keep_type';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "JobStage_keep_type"
    BEFORE UPDATE OF "type", "jobId" ON "JobStage"
    FOR EACH ROW EXECUTE FUNCTION "JobStage_keep_type"();

-- The pipeline's rules, checked at the end of each transaction that changes a job's stages:
-- 4 to 20 stages numbered from 0 with no gaps, the one applied stage first, and hired,
-- rejected and withdrawn last, once each. The same rules as the template
-- (src/schemas/pipeline-template.schema.ts).
CREATE FUNCTION "JobStage_check_pipeline"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    job_id UUID := COALESCE(NEW."jobId", OLD."jobId");
    total INTEGER;
    problem TEXT;
BEGIN
    -- A deleted job takes its stages with it: nothing to check.
    IF NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = job_id) THEN
        RETURN NULL;
    END IF;
    SELECT count(*) INTO total FROM "JobStage" WHERE "jobId" = job_id;
    IF total NOT BETWEEN 4 AND 20 THEN
        problem := 'a job has 4 to 20 stages';
    ELSIF EXISTS (SELECT 1 FROM "JobStage" WHERE "jobId" = job_id AND "position" >= total) THEN
        -- Positions are unique, so all below the count means 0 to count - 1 with no gaps.
        problem := 'stages are numbered from 0 with no gaps';
    ELSIF EXISTS (SELECT 1 FROM "JobStage" WHERE "jobId" = job_id AND ("position" = 0) <> ("type" = 'applied')) THEN
        problem := 'the one applied stage comes first';
    ELSIF EXISTS (
        SELECT 1 FROM "JobStage"
        WHERE "jobId" = job_id AND ("position" >= total - 3) <> ("type" IN ('hired', 'rejected', 'withdrawn'))
    ) OR (
        SELECT count(DISTINCT "type") FROM "JobStage" WHERE "jobId" = job_id AND "type" IN ('hired', 'rejected', 'withdrawn')
    ) <> 3 THEN
        problem := 'hired, rejected and withdrawn come last, once each';
    END IF;
    IF problem IS NOT NULL THEN
        RAISE EXCEPTION 'A job''s stages must keep the rules: %', problem
            USING ERRCODE = 'check_violation', CONSTRAINT = 'JobStage_pipeline';
    END IF;
    RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "JobStage_check_pipeline"
    AFTER INSERT OR UPDATE OR DELETE ON "JobStage"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "JobStage_check_pipeline"();

-- Jobs made before this migration get their account's template, or the defaults (the same
-- as DEFAULT_STAGES in src/lib/pipeline.ts).
INSERT INTO "JobStage" ("jobId", "position", "name", "type", "scheduling", "updatedAt")
SELECT
    j."id",
    s.ordinality - 1,
    s.stage ->> 'name',
    (s.stage ->> 'type')::"StageType",
    CASE WHEN s.stage ->> 'type' = 'interview' THEN 'fixed_time'::"InterviewScheduling" END,
    CURRENT_TIMESTAMP
FROM "Job" j
JOIN "HiringAccount" a ON a."id" = j."accountId"
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(a."pipelineTemplate", '[
    {"name": "Applied", "type": "applied"},
    {"name": "AI screened", "type": "screening"},
    {"name": "Shortlisted", "type": "shortlisted"},
    {"name": "Assessment", "type": "assessment"},
    {"name": "Interview", "type": "interview"},
    {"name": "Offer", "type": "offer"},
    {"name": "Hired", "type": "hired"},
    {"name": "Rejected", "type": "rejected"},
    {"name": "Withdrawn", "type": "withdrawn"}
]'::jsonb)) WITH ORDINALITY AS s(stage, ordinality);
