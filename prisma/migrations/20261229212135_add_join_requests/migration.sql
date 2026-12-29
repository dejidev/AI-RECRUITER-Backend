-- Milestone 16: join requests. Someone asks to join a company or agency; the owner and admins
-- approve or reject, unless the person's confirmed email is at the account's verified domain
-- (src/services/join-requests.service.ts).

-- CreateEnum
CREATE TYPE "JoinRequestStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateTable
CREATE TABLE "JoinRequest" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "accountId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "message" TEXT,
    "status" "JoinRequestStatus" NOT NULL DEFAULT 'pending',
    "role" "AccountRole",
    "answeredById" UUID,
    "answeredAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JoinRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JoinRequest_accountId_status_idx" ON "JoinRequest"("accountId", "status");

-- CreateIndex
CREATE INDEX "JoinRequest_userId_status_idx" ON "JoinRequest"("userId", "status");

-- CreateIndex
CREATE INDEX "JoinRequest_answeredById_idx" ON "JoinRequest"("answeredById");

-- AddForeignKey
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "HiringAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One pending request per person and account.
CREATE UNIQUE INDEX "JoinRequest_pending_key" ON "JoinRequest"("accountId", "userId") WHERE "status" = 'pending';

ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_message_check"
    CHECK ("message" IS NULL OR ("message" = btrim("message") AND char_length("message") BETWEEN 1 AND 500));
-- Approved requests give a role, never owner; others give none.
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_role_check"
    CHECK (("status" = 'approved') = ("role" IS NOT NULL) AND ("role" IS NULL OR "role" <> 'owner'));
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_answer_check"
    CHECK (("status" = 'pending') = ("answeredAt" IS NULL));
-- Only an approval or a rejection has someone who answered.
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_answered_by_check"
    CHECK ("answeredById" IS NULL OR "status" IN ('approved', 'rejected'));
