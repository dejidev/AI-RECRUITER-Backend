-- Milestone 14: hiring accounts (companies, agencies and individuals) and their members.

CREATE TYPE "HiringAccountKind" AS ENUM ('company', 'agency', 'individual');

CREATE TYPE "HiringAccountVerification" AS ENUM ('unverified', 'domain', 'admin');

CREATE TYPE "HiringAccountStatus" AS ENUM ('active', 'suspended', 'blocked', 'closed');

CREATE TYPE "AccountRole" AS ENUM ('owner', 'admin', 'lead_hiring_manager', 'team_member');

CREATE TABLE "HiringAccount" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "kind" "HiringAccountKind" NOT NULL,
    "name" TEXT NOT NULL,
    "website" TEXT,
    "domain" TEXT,
    "industry" TEXT,
    "size" TEXT,
    "location" TEXT,
    "about" TEXT,
    "logoId" UUID,
    "verification" "HiringAccountVerification" NOT NULL DEFAULT 'unverified',
    "status" "HiringAccountStatus" NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HiringAccount_pkey" PRIMARY KEY ("id"),
    -- Text is trimmed, and present means not empty.
    CONSTRAINT "HiringAccount_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 100),
    CONSTRAINT "HiringAccount_website_check" CHECK (
        "website" IS NULL OR ("website" ~ '^https?://[^[:space:]]+$' AND char_length("website") <= 200)
    ),
    -- A host such as acme.ng, only from a website.
    CONSTRAINT "HiringAccount_domain_check" CHECK (
        "domain" IS NULL OR (
            "website" IS NOT NULL
            AND char_length("domain") <= 253
            AND "domain" ~ '^([a-z0-9-]+\.)+[a-z0-9-]*[a-z][a-z0-9-]*$'
        )
    ),
    CONSTRAINT "HiringAccount_industry_check" CHECK (
        "industry" IS NULL OR ("industry" = btrim("industry") AND char_length("industry") BETWEEN 1 AND 100)
    ),
    CONSTRAINT "HiringAccount_size_check" CHECK (
        "size" IS NULL OR "size" IN ('1-10', '11-50', '51-200', '201-500', '501-1000', '1001+')
    ),
    CONSTRAINT "HiringAccount_location_check" CHECK (
        "location" IS NULL OR ("location" = btrim("location") AND char_length("location") BETWEEN 1 AND 100)
    ),
    CONSTRAINT "HiringAccount_about_check" CHECK (
        "about" IS NULL OR ("about" = btrim("about") AND char_length("about") BETWEEN 1 AND 5000)
    ),
    -- Individuals show only a first name and area: no website, company details or logo.
    CONSTRAINT "HiringAccount_individual_check" CHECK (
        "kind" <> 'individual' OR (
            "website" IS NULL AND "domain" IS NULL AND "industry" IS NULL AND "size" IS NULL
            AND "logoId" IS NULL AND char_length(coalesce("about", '')) <= 500
        )
    )
);

CREATE TABLE "Membership" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "AccountRole" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HiringAccount_logoId_key" ON "HiringAccount"("logoId");

CREATE INDEX "HiringAccount_domain_idx" ON "HiringAccount"("domain");

CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

CREATE UNIQUE INDEX "Membership_accountId_userId_key" ON "Membership"("accountId", "userId");

-- At most one owner per account. (Transferring ownership swaps roles in one transaction.)
CREATE UNIQUE INDEX "Membership_one_owner_key" ON "Membership"("accountId") WHERE "role" = 'owner';

ALTER TABLE "HiringAccount" ADD CONSTRAINT "HiringAccount_logoId_fkey" FOREIGN KEY ("logoId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Membership" ADD CONSTRAINT "Membership_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
