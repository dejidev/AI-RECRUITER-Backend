import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { pageArgs, type PageQuery, toPage } from "../lib/pagination.js";

/*
 * The signed-in user's sessions: the device list, and signing devices out. Signing out
 * deletes the session, so its access and refresh tokens stop working at once.
 */

/** The user's sessions that can still be used, newest first. */
export async function listSessions(userId: string, query: PageQuery) {
  const rows = await db.session.findMany({
    ...pageArgs(query, { userId, expiresAt: { gt: new Date() } }),
    select: { id: true, userAgent: true, ipAddress: true, createdAt: true, refreshedAt: true },
  });
  return toPage(rows, query);
}

/** Signs out one of the user's devices. Someone else's session is "not found", like a missing one. */
export async function endSession(userId: string, sessionId: string): Promise<void> {
  const { count } = await db.session.deleteMany({ where: { id: sessionId, userId } });
  if (count === 0) throw new HttpError(404, "That device isn't signed in");
}

/** Signs out every device, this one included. */
export async function endAllSessions(userId: string): Promise<void> {
  await db.session.deleteMany({ where: { userId } });
}
