-- Milestone 16: domain verification. A company or agency proves it controls its website's
-- domain with a code emailed to an address at that domain (src/services/verification.service.ts).

-- AlterTable
ALTER TABLE "HiringAccount" ADD COLUMN     "verifiedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "DomainVerification" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "requestedById" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DomainVerification_accountId_createdAt_idx" ON "DomainVerification"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "DomainVerification_requestedById_idx" ON "DomainVerification"("requestedById");

-- AddForeignKey
ALTER TABLE "DomainVerification" ADD CONSTRAINT "DomainVerification_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DomainVerification" ADD CONSTRAINT "DomainVerification_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- No account could be verified before this milestone, but keep the rule below true for any that were.
UPDATE "HiringAccount" SET "verifiedAt" = "updatedAt" WHERE "verification" <> 'unverified';

ALTER TABLE "HiringAccount" ADD CONSTRAINT "HiringAccount_verified_at_check"
    CHECK (("verification" = 'unverified') = ("verifiedAt" IS NULL));

ALTER TABLE "DomainVerification" ADD CONSTRAINT "DomainVerification_email_check"
    CHECK ("email" = lower("email") AND "email" LIKE '%_@_%');
ALTER TABLE "DomainVerification" ADD CONSTRAINT "DomainVerification_domain_check"
    CHECK ("domain" = lower("domain") AND char_length("domain") BETWEEN 1 AND 253);
ALTER TABLE "DomainVerification" ADD CONSTRAINT "DomainVerification_attempts_check"
    CHECK ("attempts" BETWEEN 0 AND 5);
