-- Milestone 20: the job board's search. Each job keeps the words search looks in, in a
-- column the database fills, with a GIN index, so keyword search needs no other service.

ALTER TABLE "Job" ADD COLUMN "searchVector" tsvector;

-- The words of a job, weighted: A the title, B skills, C the description, must-haves and
-- responsibilities, D nice-to-haves, benefits and certifications. 'english' keeps words'
-- stems, so "developers" finds "developer", and leaves out common words such as "the".
-- Nothing about the employer or an agency's client is in it: an individual's full name and
-- a confidential client must never be findable.
CREATE FUNCTION "job_search_vector"(job "Job") RETURNS tsvector
LANGUAGE sql STABLE AS $$
  SELECT setweight(to_tsvector('english', job."title"), 'A')
      || setweight(to_tsvector('english', array_to_string(job."skills", ' ')), 'B')
      || setweight(to_tsvector('english', concat_ws(' ',
           job."description", array_to_string(job."mustHaves", ' '), array_to_string(job."responsibilities", ' '))), 'C')
      || setweight(to_tsvector('english', array_to_string(job."niceToHaves" || job."benefits" || job."certifications", ' ')), 'D')
$$;

CREATE FUNCTION "Job_set_search_vector"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchVector" := "job_search_vector"(NEW);
  RETURN NEW;
END $$;

-- On every insert, and when any of the words change. Setting the column by hand is undone.
CREATE TRIGGER "Job_set_search_vector"
    BEFORE INSERT OR UPDATE OF "title", "skills", "description", "mustHaves", "responsibilities",
        "niceToHaves", "benefits", "certifications", "searchVector" ON "Job"
    FOR EACH ROW EXECUTE FUNCTION "Job_set_search_vector"();

-- Jobs made before this migration.
UPDATE "Job" AS job SET "searchVector" = "job_search_vector"(job);

CREATE INDEX "Job_searchVector_idx" ON "Job" USING GIN ("searchVector");

-- The job board, newest first.
CREATE INDEX "Job_status_publishedAt_idx" ON "Job"("status", "publishedAt" DESC);
