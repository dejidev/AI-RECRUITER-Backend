-- Milestone 18: screening questions applicants answer when they apply, up to 10 a job. A
-- dealbreaker lists the answers that pass.

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('yes_no', 'single_choice', 'multiple_choice', 'short_text');

-- CreateTable
CREATE TABLE "ScreeningQuestion" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "jobId" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "prompt" TEXT NOT NULL,
    "type" "QuestionType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "acceptedAnswers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ScreeningQuestion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ScreeningQuestion_prompt_check" CHECK ("prompt" = btrim("prompt") AND char_length("prompt") BETWEEN 1 AND 300),
    -- Positions 0 to 9, each used once (below): at most 10 questions a job.
    CONSTRAINT "ScreeningQuestion_position_check" CHECK ("position" BETWEEN 0 AND 9),
    CONSTRAINT "ScreeningQuestion_options_check" CHECK (
        text_list_ok("options", 10, 100) AND text_list_distinct("options")
        AND CASE WHEN "type" IN ('single_choice', 'multiple_choice') THEN cardinality("options") >= 2 ELSE cardinality("options") = 0 END
    ),
    -- A dealbreaker is on a required question, accepts some answers but not all, and never
    -- on short text.
    CONSTRAINT "ScreeningQuestion_acceptedAnswers_check" CHECK (
        text_list_ok("acceptedAnswers", 10, 100) AND text_list_distinct("acceptedAnswers")
        AND (cardinality("acceptedAnswers") = 0 OR "required")
        AND CASE "type"
            WHEN 'yes_no' THEN cardinality("acceptedAnswers") <= 1 AND "acceptedAnswers" <@ ARRAY['yes', 'no']
            WHEN 'short_text' THEN cardinality("acceptedAnswers") = 0
            ELSE "acceptedAnswers" <@ "options" AND cardinality("acceptedAnswers") < cardinality("options")
        END
    ),
    -- Checked at the end of the transaction, so questions can swap places. Also the index for
    -- a job's questions.
    CONSTRAINT "ScreeningQuestion_jobId_position_key" UNIQUE ("jobId", "position") DEFERRABLE INITIALLY DEFERRED
);

-- The same question twice, in any case, is a mistake.
CREATE UNIQUE INDEX "ScreeningQuestion_jobId_prompt_key" ON "ScreeningQuestion"("jobId", lower("prompt"));

-- AddForeignKey
ALTER TABLE "ScreeningQuestion" ADD CONSTRAINT "ScreeningQuestion_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A question's type never changes: applicants' answers depend on it.
CREATE FUNCTION "ScreeningQuestion_keep_type"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."type" <> OLD."type" OR NEW."jobId" <> OLD."jobId" THEN
        RAISE EXCEPTION 'A question''s type and job never change: add a new question instead'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'ScreeningQuestion_keep_type';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "ScreeningQuestion_keep_type"
    BEFORE UPDATE OF "type", "jobId" ON "ScreeningQuestion"
    FOR EACH ROW EXECUTE FUNCTION "ScreeningQuestion_keep_type"();
