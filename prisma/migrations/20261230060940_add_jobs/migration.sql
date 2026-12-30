-- Milestone 17: jobs. A draft needs only a title, so a long form can be saved half done;
-- publishing (milestone 19) checks the rest. Screening questions, stages and the job team
-- come in milestone 18.

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('draft', 'pending_review', 'published', 'paused', 'closed', 'expired');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('full_time', 'part_time', 'contract', 'internship', 'temporary');

-- CreateEnum
CREATE TYPE "WorkArrangement" AS ENUM ('on_site', 'remote', 'hybrid');

-- CreateEnum
CREATE TYPE "Seniority" AS ENUM ('intern', 'entry', 'mid', 'senior', 'lead', 'manager', 'director', 'executive');

-- CreateEnum
CREATE TYPE "EducationLevel" AS ENUM ('none', 'secondary', 'vocational', 'diploma', 'bachelors', 'masters', 'doctorate');

-- CreateEnum
CREATE TYPE "PayPeriod" AS ENUM ('hour', 'day', 'week', 'month', 'year');

-- CreateEnum
CREATE TYPE "ApplyMode" AS ENUM ('on_platform', 'external', 'private');

-- CreateEnum
CREATE TYPE "CoverLetter" AS ENUM ('not_asked', 'optional', 'required');

-- Whether a text list has at most max_items items, each trimmed and 1 to max_length
-- characters. Immutable, so CHECK constraints can use it.
CREATE FUNCTION text_list_ok(items TEXT[], max_items INTEGER, max_length INTEGER) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
    SELECT cardinality(items) <= max_items AND NOT EXISTS (
        SELECT 1 FROM unnest(items) AS item
        WHERE item IS NULL OR item <> btrim(item) OR char_length(item) NOT BETWEEN 1 AND max_length
    )
$$;

-- Whether no two items of a text list are the same in any case.
CREATE FUNCTION text_list_distinct(items TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
    SELECT cardinality(items) = (SELECT count(DISTINCT lower(item)) FROM unnest(items) AS item)
$$;

-- CreateTable
CREATE TABLE "Job" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "clientId" UUID,
    "status" "JobStatus" NOT NULL DEFAULT 'draft',
    "title" TEXT NOT NULL,
    "categoryId" TEXT,
    "employmentType" "EmploymentType",
    "workArrangement" "WorkArrangement",
    "remoteCountries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "remoteTimeZones" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "seniority" "Seniority",
    "minYearsExperience" SMALLINT,
    "description" TEXT,
    "responsibilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "mustHaves" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "niceToHaves" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "educationLevel" "EducationLevel",
    "certifications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "languages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "payMin" INTEGER,
    "payMax" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "payPeriod" "PayPeriod",
    "showPay" BOOLEAN NOT NULL DEFAULT true,
    "benefits" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "deadline" DATE,
    "openings" SMALLINT NOT NULL DEFAULT 1,
    "coverLetter" "CoverLetter" NOT NULL DEFAULT 'optional',
    "profileInsteadOfCv" BOOLEAN NOT NULL DEFAULT true,
    "visaSponsorship" BOOLEAN NOT NULL DEFAULT false,
    "relocationSupport" BOOLEAN NOT NULL DEFAULT false,
    "applyMode" "ApplyMode" NOT NULL DEFAULT 'on_platform',
    "externalUrl" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Job_title_check" CHECK ("title" = btrim("title") AND char_length("title") BETWEEN 1 AND 120),
    CONSTRAINT "Job_description_check" CHECK (
        "description" IS NULL OR ("description" = btrim("description") AND char_length("description") BETWEEN 1 AND 10000)
    ),
    CONSTRAINT "Job_lists_check" CHECK (
        text_list_ok("responsibilities", 30, 300) AND text_list_ok("mustHaves", 20, 300) AND text_list_ok("niceToHaves", 20, 300)
        AND text_list_ok("skills", 30, 50) AND text_list_distinct("skills")
        AND text_list_ok("certifications", 20, 100) AND text_list_distinct("certifications")
        AND text_list_ok("languages", 10, 50) AND text_list_distinct("languages")
        AND text_list_ok("benefits", 20, 100) AND text_list_distinct("benefits")
    ),
    CONSTRAINT "Job_remote_check" CHECK (
        cardinality("remoteCountries") <= 50 AND text_list_distinct("remoteCountries")
        AND array_to_string("remoteCountries", ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'
        AND text_list_ok("remoteTimeZones", 10, 60) AND text_list_distinct("remoteTimeZones")
        -- Remote limits only for remote and hybrid jobs.
        AND (
            ("workArrangement" IS NOT NULL AND "workArrangement" IN ('remote', 'hybrid'))
            OR (cardinality("remoteCountries") = 0 AND cardinality("remoteTimeZones") = 0)
        )
    ),
    CONSTRAINT "Job_experience_check" CHECK ("minYearsExperience" BETWEEN 0 AND 50),
    CONSTRAINT "Job_pay_check" CHECK (
        "payMin" BETWEEN 0 AND 1000000000 AND "payMax" BETWEEN 0 AND 1000000000 AND "payMin" <= "payMax"
    ),
    CONSTRAINT "Job_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
    CONSTRAINT "Job_openings_check" CHECK ("openings" BETWEEN 1 AND 1000),
    CONSTRAINT "Job_external_url_check" CHECK (
        "externalUrl" IS NULL
        OR ("applyMode" = 'external' AND "externalUrl" ~ '^https://[^[:space:]]+$' AND char_length("externalUrl") <= 500)
    )
);

-- CreateTable
CREATE TABLE "JobLocation" (
    "jobId" UUID NOT NULL,
    "locationId" TEXT NOT NULL,

    CONSTRAINT "JobLocation_pkey" PRIMARY KEY ("jobId","locationId")
);

-- CreateIndex
CREATE INDEX "Job_accountId_status_idx" ON "Job"("accountId", "status");

-- CreateIndex
CREATE INDEX "Job_leadId_idx" ON "Job"("leadId");

-- CreateIndex
CREATE INDEX "Job_clientId_idx" ON "Job"("clientId");

-- CreateIndex
CREATE INDEX "Job_categoryId_idx" ON "Job"("categoryId");

-- CreateIndex
CREATE INDEX "JobLocation_locationId_idx" ON "JobLocation"("locationId");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Membership"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "AgencyClient"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobLocation" ADD CONSTRAINT "JobLocation_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobLocation" ADD CONSTRAINT "JobLocation_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A job's lead is a lead hiring manager, an admin or the owner in the job's account. FOR SHARE
-- holds their row, so a change to their role waits for this transaction.
CREATE FUNCTION "Job_check_lead"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "Membership" m
        WHERE m."id" = NEW."leadId" AND m."accountId" = NEW."accountId"
            AND m."role" IN ('owner', 'admin', 'lead_hiring_manager')
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'A job''s lead must be a lead hiring manager, an admin or the owner in the same account'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Job_lead_in_account';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "Job_check_lead"
    BEFORE INSERT OR UPDATE OF "leadId", "accountId" ON "Job"
    FOR EACH ROW EXECUTE FUNCTION "Job_check_lead"();

-- And the other way round: a member who leads jobs can't become a team member until their
-- jobs pass to someone else (services/jobs.service.ts does that first).
CREATE FUNCTION "Membership_check_jobs_led"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "Job" WHERE "leadId" = NEW."id") THEN
        RAISE EXCEPTION 'A team member can''t lead jobs: pass them to someone else first'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Membership_leads_jobs';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "Membership_check_jobs_led"
    BEFORE UPDATE OF "role" ON "Membership"
    FOR EACH ROW WHEN (NEW."role" = 'team_member' AND OLD."role" <> 'team_member')
    EXECUTE FUNCTION "Membership_check_jobs_led"();

-- An agency's job names one of its own clients (only agencies have clients).
CREATE FUNCTION "Job_check_client"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "AgencyClient" c WHERE c."id" = NEW."clientId" AND c."accountId" = NEW."accountId") THEN
        RAISE EXCEPTION 'A job''s client must be one of its own agency''s clients'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'Job_client_in_account';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "Job_check_client"
    BEFORE INSERT OR UPDATE OF "clientId", "accountId" ON "Job"
    FOR EACH ROW WHEN (NEW."clientId" IS NOT NULL)
    EXECUTE FUNCTION "Job_check_client"();

-- At most 10 locations a job. Locking the job's row makes adding them one at a time.
CREATE FUNCTION "JobLocation_check_count"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "Job" WHERE "id" = NEW."jobId" FOR UPDATE;
    IF (SELECT count(*) FROM "JobLocation" WHERE "jobId" = NEW."jobId") >= 10 THEN
        RAISE EXCEPTION 'A job has at most 10 locations'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'JobLocation_count';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "JobLocation_check_count"
    BEFORE INSERT ON "JobLocation"
    FOR EACH ROW EXECUTE FUNCTION "JobLocation_check_count"();
