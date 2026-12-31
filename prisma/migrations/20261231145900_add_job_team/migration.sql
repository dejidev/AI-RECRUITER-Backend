-- Milestone 18: a job's team, the members who work on it without leading it. They see the job
-- but don't edit it.
-- CreateTable
CREATE TABLE "JobTeamMember" (
    "jobId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobTeamMember_pkey" PRIMARY KEY ("jobId","membershipId")
);

-- CreateIndex
CREATE INDEX "JobTeamMember_membershipId_idx" ON "JobTeamMember"("membershipId");

-- AddForeignKey
ALTER TABLE "JobTeamMember" ADD CONSTRAINT "JobTeamMember_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobTeamMember" ADD CONSTRAINT "JobTeamMember_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Who can be on a job's team: a team member or a lead hiring manager in the job's account who
-- doesn't lead it. At most 50 a job.
CREATE FUNCTION "JobTeamMember_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "Job" WHERE "id" = NEW."jobId" FOR UPDATE;
    IF NOT EXISTS (
        SELECT 1 FROM "Job" j JOIN "Membership" m ON m."accountId" = j."accountId"
        WHERE j."id" = NEW."jobId" AND m."id" = NEW."membershipId"
            AND m."role" IN ('team_member', 'lead_hiring_manager') AND j."leadId" <> m."id"
    ) THEN
        RAISE EXCEPTION 'A job''s team is team members and lead hiring managers in its account, but not its lead'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'JobTeamMember_member';
    END IF;
    IF TG_OP = 'INSERT' AND (SELECT count(*) FROM "JobTeamMember" WHERE "jobId" = NEW."jobId") >= 50 THEN
        RAISE EXCEPTION 'A job''s team has at most 50 members'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'JobTeamMember_count';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER "JobTeamMember_check"
    BEFORE INSERT OR UPDATE OF "jobId", "membershipId" ON "JobTeamMember"
    FOR EACH ROW EXECUTE FUNCTION "JobTeamMember_check"();

-- A member who becomes a job's lead leaves its team: they edit it now.
CREATE FUNCTION "Job_lead_leaves_team"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "JobTeamMember" WHERE "jobId" = NEW."id" AND "membershipId" = NEW."leadId";
    RETURN NULL;
END
$$;

CREATE TRIGGER "Job_lead_leaves_team"
    AFTER UPDATE OF "leadId" ON "Job"
    FOR EACH ROW WHEN (NEW."leadId" IS DISTINCT FROM OLD."leadId")
    EXECUTE FUNCTION "Job_lead_leaves_team"();

-- A member who becomes an admin or the owner leaves every team: they see every job now.
CREATE FUNCTION "Membership_leave_teams"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "JobTeamMember" WHERE "membershipId" = NEW."id";
    RETURN NULL;
END
$$;

CREATE TRIGGER "Membership_leave_teams"
    AFTER UPDATE OF "role" ON "Membership"
    FOR EACH ROW WHEN (NEW."role" IN ('owner', 'admin') AND OLD."role" NOT IN ('owner', 'admin'))
    EXECUTE FUNCTION "Membership_leave_teams"();
