-- Milestone 10: password reset links are email tokens too, with their own purpose. The value isn't used
-- in this migration, so adding it inside the migration's transaction is fine.

-- AlterEnum
ALTER TYPE "EmailTokenPurpose" ADD VALUE 'reset_password';
