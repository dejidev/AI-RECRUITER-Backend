import { Prisma, type User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { sendJob, sendJobOnce } from "../lib/queue.js";
import { queueEmail } from "./auth.service.js";
import { peekEmailToken, useEmailToken } from "./email-tokens.service.js";
import { checkNewPassword } from "./passwords.service.js";

/** A 400 on one field, the way schema checks report it. */
const wrongField = (field: string, message: string) =>
  new HttpError(400, `${field}: ${message}`, { code: "VALIDATION_FAILED", details: [{ field, message }] });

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

  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw wrongField("currentPassword", "is wrong");
  }
  if (input.newPassword === input.currentPassword) {
    throw wrongField("newPassword", "must be different from your current password");
  }
  await checkNewPassword(input.newPassword, user.email, "newPassword");

  const passwordHash = await hashPassword(input.newPassword);
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { passwordHash } }),
    db.session.deleteMany({ where: { userId: user.id, id: { not: auth.sessionId } } }),
  ]);
  await queueEmail(() => sendJob("email.password-changed", { userId: user.id, how: "change" }), "change-password");
}

const addressTaken = () => new HttpError(409, "That email address now belongs to another account");

/** At most one email a minute about changing an account's address, and one an hour to an address with an account. */
export const CHANGE_EMAIL_EVERY_SECONDS = 60;
export const EMAIL_TAKEN_NOTICE_EVERY_SECONDS = 60 * 60;

/**
 * Starts changing the email: a link to confirm goes to the new address, and the address
 * changes only when it's opened. If the new address has an account, its owner is told
 * instead. Either way the caller gives the same answer, and extra emails within the limits
 * are dropped without saying so, so this can't be used to find out who has an account.
 */
export async function changeEmail(user: User, input: { password: string; newEmail: string }): Promise<void> {
  if (!(await verifyPassword(input.password, user.passwordHash))) throw wrongField("password", "is wrong");
  if (input.newEmail === user.email) throw wrongField("newEmail", "is already your email address");

  const owner = await db.user.findUnique({ where: { email: input.newEmail }, select: { id: true } });
  if (owner) {
    const ownerId = owner.id;
    await queueEmail(
      () => sendJobOnce("email.email-taken", { userId: ownerId }, { key: ownerId, seconds: EMAIL_TAKEN_NOTICE_EVERY_SECONDS }),
      "change-email",
    );
    return;
  }
  const userId = user.id;
  const newEmail = input.newEmail;
  await queueEmail(
    () => sendJobOnce("email.change-email", { userId, newEmail }, { key: userId, seconds: CHANGE_EMAIL_EVERY_SECONDS }),
    "change-email",
  );
}

/**
 * Changes the email with the link sent to the new address, which also confirms it. Everyone
 * stays signed in. If the old address was confirmed, it gets a notice with a link to undo
 * the change; an unconfirmed one may be someone else's, so it gets nothing.
 */
export async function confirmEmailChange(token: string): Promise<void> {
  const invalid = () =>
    new HttpError(400, "This link is invalid, used or expired. Ask for a new one", { code: "INVALID_TOKEN" });
  const link = await peekEmailToken(token, "change_email");
  if (!link?.newEmail) throw invalid();
  // Checked before using the link, so the user's links to other addresses keep working.
  if (await db.user.findUnique({ where: { email: link.newEmail }, select: { id: true } })) throw addressTaken();

  const used = await useEmailToken(token, "change_email");
  if (!used?.newEmail) throw invalid();
  const { userId, email: oldEmail } = used;
  const newEmail = used.newEmail;
  const before = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { emailVerifiedAt: true } });
  try {
    await db.user.update({ where: { id: userId }, data: { email: newEmail, emailVerifiedAt: new Date() } });
  } catch (err) {
    // Someone signed up with the address after the link was sent.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw addressTaken();
    throw err;
  }
  if (before.emailVerifiedAt) {
    await queueEmail(() => sendJob("email.email-changed", { userId, oldEmail, newEmail }), "confirm-email-change");
  }
}

/**
 * Undoes an email change with the link sent to the old address: puts it back, counts it as
 * confirmed, and signs out every device, as whoever made the change may be signed in.
 */
export async function undoEmailChange(token: string): Promise<void> {
  const invalid = () =>
    new HttpError(400, "This link is invalid, used or expired", { code: "INVALID_TOKEN" });
  const link = await peekEmailToken(token, "undo_email_change");
  if (!link?.newEmail) throw invalid();
  if (await db.user.findUnique({ where: { email: link.newEmail }, select: { id: true } })) throw addressTaken();

  const used = await useEmailToken(token, "undo_email_change");
  if (!used?.newEmail) throw invalid();
  const { userId } = used;
  try {
    await db.$transaction([
      db.user.update({ where: { id: userId }, data: { email: used.newEmail, emailVerifiedAt: new Date() } }),
      db.session.deleteMany({ where: { userId } }),
    ]);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw addressTaken();
    throw err;
  }
  await queueEmail(() => sendJob("email.email-change-undone", { userId }), "undo-email-change");
}
