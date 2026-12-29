-- Milestone 11: links to change the email address, and to undo a change.
-- Adding enum values in one migration needs PostgreSQL 12 or later (Neon runs 17).
ALTER TYPE "EmailTokenPurpose" ADD VALUE 'change_email';
ALTER TYPE "EmailTokenPurpose" ADD VALUE 'undo_email_change';

-- The address to change to, or for an undo, the address to put back. Only email changes set it.
ALTER TABLE "EmailToken" ADD COLUMN "newEmail" TEXT;
ALTER TABLE "EmailToken" ADD CONSTRAINT "EmailToken_newEmail_check"
  CHECK ("newEmail" IS NULL OR char_length("newEmail") BETWEEN 3 AND 254);
