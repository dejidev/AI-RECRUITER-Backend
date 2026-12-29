-- Milestone 15: a team member can report to a lead hiring manager in the same account.

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "leadId" UUID;

-- CreateIndex
CREATE INDEX "Membership_leadId_idx" ON "Membership"("leadId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Membership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only team members report to a lead, and nobody to themselves.
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_lead_check"
  CHECK ("leadId" IS NULL OR ("role" = 'team_member' AND "leadId" <> "id"));

-- The lead must be a lead hiring manager in the same account. FOR SHARE holds the lead's
-- row, so a change to their role waits for this transaction (and then clears the lead, below).
CREATE FUNCTION "Membership_check_lead"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Membership" m
    WHERE m."id" = NEW."leadId" AND m."accountId" = NEW."accountId" AND m."role" = 'lead_hiring_manager'
    FOR SHARE
  ) THEN
    RAISE EXCEPTION 'A team member''s lead must be a lead hiring manager in the same account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Membership_lead_in_account';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Membership_check_lead"
  BEFORE INSERT OR UPDATE OF "leadId", "accountId" ON "Membership"
  FOR EACH ROW WHEN (NEW."leadId" IS NOT NULL)
  EXECUTE FUNCTION "Membership_check_lead"();

-- A lead who gets another role no longer leads anyone: their team members stay, without a lead.
CREATE FUNCTION "Membership_release_team"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Membership" SET "leadId" = NULL, "updatedAt" = now() WHERE "leadId" = NEW."id";
  RETURN NULL;
END
$$;

CREATE TRIGGER "Membership_release_team"
  AFTER UPDATE OF "role" ON "Membership"
  FOR EACH ROW WHEN (OLD."role" = 'lead_hiring_manager' AND NEW."role" <> 'lead_hiring_manager')
  EXECUTE FUNCTION "Membership_release_team"();
