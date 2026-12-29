-- Milestone 16: agency clients (the companies an agency hires for) and the pipeline template
-- (the stages new jobs start with; null means the defaults in src/lib/pipeline.ts).

-- AlterTable
ALTER TABLE "HiringAccount" ADD COLUMN     "pipelineTemplate" JSONB;

-- The API checks each stage (src/schemas/pipeline-template.schema.ts); this keeps the shape.
ALTER TABLE "HiringAccount" ADD CONSTRAINT "HiringAccount_pipeline_template_check" CHECK (
    "pipelineTemplate" IS NULL OR (
        jsonb_typeof("pipelineTemplate") = 'array' AND jsonb_array_length("pipelineTemplate") BETWEEN 4 AND 20
    )
);

-- CreateTable
CREATE TABLE "AgencyClient" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "website" TEXT,
    "industry" TEXT,
    "about" TEXT,
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgencyClient_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgencyClient_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 100),
    CONSTRAINT "AgencyClient_website_check" CHECK (
        "website" IS NULL OR ("website" ~ '^https?://[^[:space:]]+$' AND char_length("website") <= 200)
    ),
    CONSTRAINT "AgencyClient_industry_check" CHECK (
        "industry" IS NULL OR ("industry" = btrim("industry") AND char_length("industry") BETWEEN 1 AND 100)
    ),
    CONSTRAINT "AgencyClient_about_check" CHECK (
        "about" IS NULL OR ("about" = btrim("about") AND char_length("about") BETWEEN 1 AND 2000)
    )
);

-- Names are unique within an agency in any case. Also the index for listing an agency's clients.
CREATE UNIQUE INDEX "AgencyClient_accountId_name_key" ON "AgencyClient"("accountId", lower("name"));

-- AddForeignKey
ALTER TABLE "AgencyClient" ADD CONSTRAINT "AgencyClient_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only agencies have clients. An account's kind never changes, so checking on insert is enough.
CREATE FUNCTION "AgencyClient_check_agency"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "HiringAccount" WHERE "id" = NEW."accountId" AND "kind" = 'agency') THEN
        RAISE EXCEPTION 'only agencies have clients' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "AgencyClient_check_agency"
    BEFORE INSERT OR UPDATE OF "accountId" ON "AgencyClient"
    FOR EACH ROW EXECUTE FUNCTION "AgencyClient_check_agency"();
