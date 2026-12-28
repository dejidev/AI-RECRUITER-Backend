-- Milestone 8: accounts (User) and signed-in devices (Session).

-- CreateEnum
CREATE TYPE "UserKind" AS ENUM ('member', 'staff');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'suspended', 'banned');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "email" TEXT NOT NULL,
    "emailVerifiedAt" TIMESTAMPTZ(3),
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "kind" "UserKind" NOT NULL DEFAULT 'member',
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "userId" UUID NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "tokenSecret" BYTEA NOT NULL,
    "refreshedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "userAgent" TEXT,
    "ipAddress" INET,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Checks Prisma can't express in the schema. The app checks all of these first and
-- gives clear errors; these stop a script or a bug from saving bad rows.
-- One address, one account: emails are stored trimmed and lowercased.
ALTER TABLE "User" ADD CONSTRAINT "User_email_check"
  CHECK ("email" = lower(btrim("email")) AND char_length("email") BETWEEN 3 AND 254 AND "email" LIKE '%_@_%');
ALTER TABLE "User" ADD CONSTRAINT "User_name_check"
  CHECK (char_length(btrim("name")) BETWEEN 1 AND 100);
-- International format: a plus sign and 8 to 15 digits.
ALTER TABLE "User" ADD CONSTRAINT "User_phone_check" CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "Session" ADD CONSTRAINT "Session_generation_check" CHECK ("generation" >= 0);
ALTER TABLE "Session" ADD CONSTRAINT "Session_tokenSecret_check" CHECK (octet_length("tokenSecret") = 32);
ALTER TABLE "Session" ADD CONSTRAINT "Session_userAgent_check" CHECK (char_length("userAgent") <= 512);
