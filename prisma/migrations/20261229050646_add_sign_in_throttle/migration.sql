-- Milestone 10: failed sign-ins, counted per email address (as a SHA-256, so no addresses
-- are stored) and per IP address, for the sign-in lockout.

-- CreateTable
CREATE TABLE "SignInThrottle" (
    "key" TEXT NOT NULL,
    "failures" INTEGER NOT NULL,
    "lastFailureAt" TIMESTAMPTZ(3) NOT NULL,
    "lockedUntil" TIMESTAMPTZ(3),

    CONSTRAINT "SignInThrottle_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "SignInThrottle_key_check" CHECK ("key" ~ '^(email:[0-9a-f]{64}|ip:[0-9a-fA-F.:/]{1,64})$'),
    CONSTRAINT "SignInThrottle_failures_check" CHECK ("failures" >= 1)
);

-- CreateIndex
CREATE INDEX "SignInThrottle_lastFailureAt_idx" ON "SignInThrottle"("lastFailureAt");
