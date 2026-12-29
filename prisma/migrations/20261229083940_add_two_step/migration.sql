-- Milestone 12: two-step verification with an authenticator app, and recovery codes.

-- The authenticator secret, encrypted for the user ("v1." and base64url, src/lib/encryption.ts).
-- Two-step is on once twoStepEnabledAt is set, which needs a secret.
ALTER TABLE "User" ADD COLUMN "twoStepEnabledAt" TIMESTAMPTZ(3),
ADD COLUMN "twoStepLastStep" INTEGER,
ADD COLUMN "twoStepSecret" TEXT;

ALTER TABLE "User" ADD CONSTRAINT "User_twoStepSecret_check"
  CHECK ("twoStepSecret" IS NULL OR "twoStepSecret" ~ '^v1\.[A-Za-z0-9_-]{40,200}$');
ALTER TABLE "User" ADD CONSTRAINT "User_twoStepEnabledAt_check"
  CHECK ("twoStepEnabledAt" IS NULL OR "twoStepSecret" IS NOT NULL);
ALTER TABLE "User" ADD CONSTRAINT "User_twoStepLastStep_check"
  CHECK ("twoStepLastStep" IS NULL OR "twoStepLastStep" >= 0);

-- Single-use codes, stored as HMAC-SHA256 in lowercase hex. Using one deletes it.
CREATE TABLE "RecoveryCode" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "userId" UUID NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RecoveryCode_codeHash_check" CHECK ("codeHash" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "RecoveryCode_userId_codeHash_key" ON "RecoveryCode"("userId", "codeHash");

ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
