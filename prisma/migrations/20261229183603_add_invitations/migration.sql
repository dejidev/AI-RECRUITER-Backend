-- Milestone 15: invitations to join a hiring account.

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('pending', 'accepted', 'declined', 'cancelled');

-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "AccountRole" NOT NULL,
    "leadId" UUID,
    "invitedById" UUID NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'pending',
    "sendCount" INTEGER NOT NULL DEFAULT 1,
    "lastSentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "answeredAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Invitation_accountId_createdAt_idx" ON "Invitation"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "Invitation_invitedById_idx" ON "Invitation"("invitedById");

-- CreateIndex
CREATE INDEX "Invitation_leadId_idx" ON "Invitation"("leadId");

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Membership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One pending invitation per address per account.
CREATE UNIQUE INDEX "Invitation_pending_email_key" ON "Invitation"("accountId", "email") WHERE "status" = 'pending';

ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_role_check" CHECK ("role" <> 'owner');
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_lead_check" CHECK ("leadId" IS NULL OR "role" = 'team_member');
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_email_check"
  CHECK ("email" = lower("email") AND char_length("email") <= 254 AND "email" ~ '^[^@[:space:]]+@[^@[:space:]]+$');
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_sendCount_check" CHECK ("sendCount" BETWEEN 1 AND 4);
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_answer_check" CHECK (("status" = 'pending') = ("answeredAt" IS NULL));
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_expiry_check" CHECK ("expiresAt" > "createdAt");

-- The sender is a member of the account, and the lead (if any) a lead hiring manager in it.
-- Each is checked when it's set or the account changes, not when deleting a member clears
-- an invitation's lead (ON DELETE SET NULL) while that member's own invitations go too.
CREATE FUNCTION "Invitation_check_members"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."invitedById" IS DISTINCT FROM OLD."invitedById" OR NEW."accountId" IS DISTINCT FROM OLD."accountId" THEN
    IF NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."id" = NEW."invitedById" AND m."accountId" = NEW."accountId") THEN
      RAISE EXCEPTION 'An invitation''s sender must be a member of its account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'Invitation_sender_in_account';
    END IF;
  END IF;
  IF NEW."leadId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."leadId" IS DISTINCT FROM OLD."leadId" OR NEW."accountId" IS DISTINCT FROM OLD."accountId") THEN
    IF NOT EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = NEW."leadId" AND m."accountId" = NEW."accountId" AND m."role" = 'lead_hiring_manager'
      FOR SHARE
    ) THEN
      RAISE EXCEPTION 'An invitation''s lead must be a lead hiring manager in its account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'Invitation_lead_in_account';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Invitation_check_members"
  BEFORE INSERT OR UPDATE OF "leadId", "invitedById", "accountId" ON "Invitation"
  FOR EACH ROW EXECUTE FUNCTION "Invitation_check_members"();

-- A lead who gets another role no longer leads anyone: pending invitations to their team
-- lose the lead too.
CREATE OR REPLACE FUNCTION "Membership_release_team"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Membership" SET "leadId" = NULL, "updatedAt" = now() WHERE "leadId" = NEW."id";
  UPDATE "Invitation" SET "leadId" = NULL, "updatedAt" = now() WHERE "leadId" = NEW."id";
  RETURN NULL;
END
$$;
