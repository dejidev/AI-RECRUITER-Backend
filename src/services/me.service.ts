import type { User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { sendJob } from "../lib/queue.js";
import { queueEmail } from "./auth.service.js";
import { checkNewPassword } from "./passwords.service.js";

/** Changes the user's name or phone number. A field left out stays as it is. */
export function updateMe(userId: string, changes: { name?: string; phone?: string | null }): Promise<User> {
  return db.user.update({ where: { id: userId }, data: changes });
}

/**
 * Changes the password, given the current one. This device stays signed in; every other
 * session ends, and the owner is told by email. A wrong current password is a 400 on that
 * field, not a 401: the session is fine, and a 401 would send the app to sign in again.
 */
export async function changePassword(
  auth: { user: User; sessionId: string },
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  const { user } = auth;
  const refuse = (field: string, message: string) =>
    new HttpError(400, `${field}: ${message}`, { code: "VALIDATION_FAILED", details: [{ field, message }] });

  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw refuse("currentPassword", "is wrong");
  }
  if (input.newPassword === input.currentPassword) {
    throw refuse("newPassword", "must be different from your current password");
  }
  await checkNewPassword(input.newPassword, user.email, "newPassword");

  const passwordHash = await hashPassword(input.newPassword);
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { passwordHash } }),
    db.session.deleteMany({ where: { userId: user.id, id: { not: auth.sessionId } } }),
  ]);
  await queueEmail(() => sendJob("email.password-changed", { userId: user.id, how: "change" }), "change-password");
}
