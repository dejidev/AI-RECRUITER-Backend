import {
  accountLockedMessage,
  type TwoStepEvent,
  twoStepMessage,
  CHANGE_EMAIL_HOURS,
  changeEmailMessage,
  emailChangedMessage,
  emailChangeUndoneMessage,
  emailTakenMessage,
  UNDO_EMAIL_CHANGE_DAYS,
  newSignInMessage,
  passwordChangedMessage,
  RESET_PASSWORD_HOURS,
  resetPasswordMessage,
  signUpAttemptMessage,
  VERIFY_EMAIL_HOURS,
  verifyEmailMessage,
} from "../emails/account.js";
import { db } from "../lib/db.js";
import { emailSender } from "../lib/email.js";
import { describeDevice } from "../lib/user-agent.js";
import { createEmailToken } from "./email-tokens.service.js";
import { LOCK_MINUTES } from "./sign-in-throttle.service.js";

/*
 * The emails about an account, sent by the worker's email jobs (src/queue/handlers.ts).
 * Each looks the user up when it runs, so it goes to the address the account has then,
 * and returns what happened, which is kept as the job's output: no address, no link.
 */

export type EmailOutcome = { sent: true; emailId: string } | { sent: false; reason: string };

/** Emails a new verification link, unless the address is confirmed already. */
export async function sendVerificationEmail(userId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, emailVerifiedAt: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  if (user.emailVerifiedAt) return { sent: false, reason: "the address is confirmed already" };

  // A new link at each try. No idempotency key: a retry's email differs (another link),
  // and in the rare case the first try did arrive, both links work.
  const token = await createEmailToken(user, "verify_email", VERIFY_EMAIL_HOURS);
  const { id } = await emailSender.send({ to: user.email, ...verifyEmailMessage(token) });
  return { sent: true, emailId: id };
}

/** Tells the owner of an address that someone tried to sign up with it. */
export async function sendSignUpAttemptEmail(userId: string, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  // The same email at each try, so the key stops a retry sending it twice.
  const { id } = await emailSender.send(
    { to: user.email, ...signUpAttemptMessage() },
    { idempotencyKey: `sign-up-attempt/${jobId}` },
  );
  return { sent: true, emailId: id };
}

/** Emails a link to set a new password. */
export async function sendPasswordResetEmail(userId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  // A new link at each try, as for verification.
  const token = await createEmailToken(user, "reset_password", RESET_PASSWORD_HOURS);
  const { id } = await emailSender.send({ to: user.email, ...resetPasswordMessage(token) });
  return { sent: true, emailId: id };
}

/** Tells the owner that the password was reset or changed. */
export async function sendPasswordChangedEmail(
  userId: string,
  how: "reset" | "change",
  jobId: string,
): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const { id } = await emailSender.send(
    { to: user.email, ...passwordChangedMessage(how) },
    { idempotencyKey: `password-changed/${jobId}` },
  );
  return { sent: true, emailId: id };
}

/** Tells the owner that wrong passwords locked their account's sign-in. */
export async function sendAccountLockedEmail(userId: string, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const { id } = await emailSender.send(
    { to: user.email, ...accountLockedMessage(LOCK_MINUTES) },
    { idempotencyKey: `account-locked/${jobId}` },
  );
  return { sent: true, emailId: id };
}

/**
 * Tells the owner about a sign-in from a new device. If that session has ended by now, the
 * email still goes, without the device's details.
 */
export async function sendNewSignInEmail(userId: string, sessionId: string, at: string, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const session = await db.session.findUnique({ where: { id: sessionId }, select: { userAgent: true, ipAddress: true } });
  const message = newSignInMessage({
    device: describeDevice(session?.userAgent ?? null),
    ipAddress: session?.ipAddress ?? null,
    at: new Date(at),
  });
  const { id } = await emailSender.send({ to: user.email, ...message }, { idempotencyKey: `new-sign-in/${jobId}` });
  return { sent: true, emailId: id };
}

/** Emails a link to confirm a new address to that address. */
export async function sendEmailChangeLink(userId: string, newEmail: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  if (user.email === newEmail) return { sent: false, reason: "the account has that address already" };
  // A new link at each try, as for verification.
  const token = await createEmailToken(user, "change_email", CHANGE_EMAIL_HOURS, newEmail);
  const { id } = await emailSender.send({ to: newEmail, ...changeEmailMessage(token) });
  return { sent: true, emailId: id };
}

/** Tells the owner of an address that someone tried to change another account's email to it. */
export async function sendEmailTakenNotice(userId: string, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const { id } = await emailSender.send(
    { to: user.email, ...emailTakenMessage() },
    { idempotencyKey: `email-taken/${jobId}` },
  );
  return { sent: true, emailId: id };
}

/**
 * Tells the old address that the email changed, with a link to undo it. The link is tied
 * to the new address, so it stops working if the address changes again.
 */
export async function sendEmailChangedNotice(userId: string, oldEmail: string, newEmail: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  if (user.email !== newEmail) return { sent: false, reason: "the address has changed again" };
  // A new link at each try, as for verification.
  const token = await createEmailToken(user, "undo_email_change", UNDO_EMAIL_CHANGE_DAYS * 24, oldEmail);
  const { id } = await emailSender.send({ to: oldEmail, ...emailChangedMessage(newEmail, token) });
  return { sent: true, emailId: id };
}

/** Confirms to the restored address that an email change was undone. */
export async function sendEmailChangeUndoneEmail(userId: string, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const { id } = await emailSender.send(
    { to: user.email, ...emailChangeUndoneMessage() },
    { idempotencyKey: `email-change-undone/${jobId}` },
  );
  return { sent: true, emailId: id };
}

/** Tells the owner about a change to two-step verification. */
export async function sendTwoStepEmail(userId: string, event: TwoStepEvent, jobId: string): Promise<EmailOutcome> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, _count: { select: { recoveryCodes: true } } },
  });
  if (!user) return { sent: false, reason: "the account was deleted" };
  const { id } = await emailSender.send(
    { to: user.email, ...twoStepMessage(event, user._count.recoveryCodes) },
    { idempotencyKey: `two-step/${jobId}` },
  );
  return { sent: true, emailId: id };
}
