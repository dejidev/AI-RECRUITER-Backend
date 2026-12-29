-- Milestone 11: which emails each user wants, by topic. A row is made at the user's first
-- change; until then the defaults apply (src/services/notification-settings.service.ts
-- keeps a copy of them, which the tests compare).
CREATE TABLE "NotificationSettings" (
    "userId" UUID NOT NULL,
    "applicationUpdates" BOOLEAN NOT NULL DEFAULT true,
    "newApplicants" BOOLEAN NOT NULL DEFAULT true,
    "interviewReminders" BOOLEAN NOT NULL DEFAULT true,
    "productNews" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "NotificationSettings" ADD CONSTRAINT "NotificationSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
