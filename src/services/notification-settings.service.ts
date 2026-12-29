import { db } from "../lib/db.js";
import type { EmailTopics } from "../schemas/me.schema.js";

/*
 * Which emails each user wants. A user's row is made at their first change; until then the
 * defaults below apply, which match the table's.
 */

export const DEFAULT_EMAIL_TOPICS: EmailTopics = {
  applicationUpdates: true,
  newApplicants: true,
  interviewReminders: true,
  productNews: false,
};

const topics = { applicationUpdates: true, newApplicants: true, interviewReminders: true, productNews: true } as const;

export async function getNotificationSettings(userId: string): Promise<{ email: EmailTopics }> {
  const row = await db.notificationSettings.findUnique({ where: { userId }, select: topics });
  return { email: row ?? DEFAULT_EMAIL_TOPICS };
}

/** Changes the topics given and keeps the others. Returns all of them. */
export async function updateNotificationSettings(
  userId: string,
  changes: Partial<EmailTopics>,
): Promise<{ email: EmailTopics }> {
  const row = await db.notificationSettings.upsert({
    where: { userId },
    create: { userId, ...changes },
    update: changes,
    select: topics,
  });
  return { email: row };
}
