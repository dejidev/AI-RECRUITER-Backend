import { Prisma, type User, type UserKind } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { fieldError, HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { queueEmail, sendJob, sendJobOnce } from "../lib/queue.js";
import { peekEmailToken, useEmailToken } from "./email-tokens.service.js";
import { recognizeDevice } from "./known-devices.service.js";
import { passesSecondStep } from "./two-step.service.js";
import { checkNewPassword } from "./passwords.service.js";
import {
  checkSignInAllowed,
  clearSignInFailures,
  LOCK_MINUTES,
  recordFailedSignIn,
} from "./sign-in-throttle.service.js";
import {
  type AccessClaims,
  hashLinkToken,
  makeRefreshToken,
  newLinkToken,
  newTokenSecret,
  readRefreshToken,
  refreshTokenIsGenuine,
  SESSION_DAYS,
  signAccessToken,
} from "../lib/tokens.js";

/** What a sign-in records about the device, for the device list. */
export interface Device {
  userAgent: string | null;
  ipAddress: string | null;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** When the session ends unless refreshed first (for staff, however often it is). */
  sessionExpiresAt: Date;
}

export interface SignedIn extends Tokens {
  user: User;
}

const HOUR_MS = 60 * 60 * 1000;
/** Staff sessions end this long after signing in; refreshing doesn't extend them. */
export const STAFF_SESSION_HOURS = 12;
/** A session's end: 30 days from now for members, 12 hours for staff. */
export const sessionExpiry = (kind: UserKind, from = new Date()) =>
  new Date(from.getTime() + (kind === "staff" ? STAFF_SESSION_HOURS : SESSION_DAYS * 24) * HOUR_MS);

/**
 * At most one verification email a minute per account, from sign-up or asking again, and
 * one sign-up notice an hour. pg-boss counts by the clock (one per minute from :00 to :59).
 */
export const VERIFY_EMAIL_EVERY_SECONDS = 60;
export const SIGN_UP_NOTICE_EVERY_SECONDS = 60 * 60;
/** At most one password reset email a minute per account. */
export const RESET_EMAIL_EVERY_SECONDS = 60;

/**
 * Creates an account and emails a link to confirm the address. If the address already has
 * an account, that account is left alone and its owner is told instead. Either way the
 * caller gives the same answer, so nobody can use sign-up to find out who has an account.
 */
export async function signUp(input: { name: string; email: string; password: string }): Promise<void> {
  // The same check whether or not the address has an account, so it reveals nothing.
  await checkNewPassword(input.password, input.email);
  // Hashing comes first in both cases, so both take as long.
  const passwordHash = await hashPassword(input.password);
  let created: { id: string } | null = null;
  try {
    created = await db.user.create({ data: { name: input.name, email: input.email, passwordHash }, select: { id: true } });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }

  if (created) {
    const userId = created.id;
    await queueEmail(() => sendJobOnce("email.verify-address", { userId }, { key: userId, seconds: VERIFY_EMAIL_EVERY_SECONDS }));
    return;
  }
  // Never a verification link here: confirming an account someone else made with your
  // address would hand it to them. Its owner can sign in, or reset the password.
  const owner = await db.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (owner) {
    const userId = owner.id;
    await queueEmail(() => sendJobOnce("email.sign-up-attempt", { userId }, { key: userId, seconds: SIGN_UP_NOTICE_EVERY_SECONDS }));
  }
}

/**
 * Emails a link to set a new password, if the address has an account. The caller gives the
 * same answer either way, and the email is queued without waiting so both take as long.
 * Asking again within a minute sends nothing more.
 */
export async function forgotPassword(email: string): Promise<void> {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  const userId = user.id;
  void queueEmail(
    () => sendJobOnce("email.password-reset", { userId }, { key: userId, seconds: RESET_EMAIL_EVERY_SECONDS }),
    "forgot-password",
  );
}

const INVALID_LINK = "This link is invalid, used or expired. Ask for a new one";

/**
 * Sets a new password with a reset link. The password is checked before the link is used,
 * so a refused one can be fixed and sent again. Then every session ends, the address counts
 * as confirmed (the link proves the person reads it) and the owner is told.
 */
export async function resetPassword(input: { token: string; password: string }): Promise<void> {
  const owner = await peekEmailToken(input.token, "reset_password");
  if (!owner) throw new HttpError(400, INVALID_LINK, { code: "INVALID_TOKEN" });
  await checkNewPassword(input.password, owner.email);
  const passwordHash = await hashPassword(input.password);

  const used = await useEmailToken(input.token, "reset_password");
  if (!used) throw new HttpError(400, INVALID_LINK, { code: "INVALID_TOKEN" });
  const userId = used.userId;
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash } }),
    db.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } }),
    db.session.deleteMany({ where: { userId } }),
  ]);
  // The link proves who they are, so a sign-in lock on the address ends too.
  await clearSignInFailures(used.email);
  await queueEmail(() => sendJob("email.password-changed", { userId, how: "reset" }), "reset-password");
}

/** Confirms the address a verification link was sent to. */
export async function verifyEmail(token: string): Promise<void> {
  const used = await useEmailToken(token, "verify_email");
  if (!used) {
    throw new HttpError(400, "This link is invalid, used or expired. Ask for a new one", { code: "INVALID_TOKEN" });
  }
  await db.user.updateMany({ where: { id: used.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
}

/** Queues a new verification email for a signed-in user whose address isn't confirmed yet. */
export async function resendVerificationEmail(user: User): Promise<void> {
  if (user.emailVerifiedAt) {
    throw new HttpError(409, "Your email address is confirmed already", { code: "EMAIL_ALREADY_VERIFIED" });
  }
  const jobId = await sendJobOnce(
    "email.verify-address",
    { userId: user.id },
    { key: user.id, seconds: VERIFY_EMAIL_EVERY_SECONDS },
  );
  if (!jobId) throw new HttpError(429, "A link was sent less than a minute ago. Please wait a minute before asking again");
}

/** A real hash of nothing anyone knows, checked when the email is unknown. */
let dummyHash: Promise<string> | undefined;

/**
 * Checks the email and password, then starts a session on this device. `deviceCookie` is
 * the browser's device cookie, if it sent one; the answer has the value to keep.
 */
/** How long the second step of a sign-in can take, and how many wrong codes it allows. */
export const CHALLENGE_MINUTES = 5;
export const CHALLENGE_TRIES = 5;

/** The answer to a right password when two-step is on: the token for the second step. */
export interface TwoStepChallenge {
  challengeToken: string;
  expiresAt: Date;
}

/**
 * Checks the email and password. Signs in, or, if two-step is on, returns a challenge for
 * the second step (signInTwoStep). Failed sign-ins are counted until a sign-in finishes, so
 * the lockout covers wrong codes too.
 */
export async function signIn(
  input: { email: string; password: string },
  device: Device,
  deviceCookie: string | null = null,
): Promise<(SignedIn & { deviceCookie: string }) | TwoStepChallenge> {
  // Before the password is checked, so a locked account can't be guessed at.
  await checkSignInAllowed(input.email, device.ipAddress);
  const user = await db.user.findUnique({ where: { email: input.email } });
  // An unknown email still costs one password check, so the answer's timing doesn't
  // tell whether the address has an account.
  const matches = await verifyPassword(input.password, user?.passwordHash ?? (await (dummyHash ??= hashPassword(""))));
  if (!user || !matches) {
    await failSignIn(input.email, device, user);
    throw new HttpError(401, "Wrong email or password", { code: "INVALID_CREDENTIALS" });
  }
  // Only said once the password is right, so it reveals nothing to a guesser.
  if (user.status !== "active") {
    throw new HttpError(403, `This account is ${user.status}`, { code: "ACCOUNT_DISABLED" });
  }
  // Staff without two-step sign in with the password only to turn it on: their staff
  // tools stay closed until they do (requireStaff).
  if (user.twoStepEnabledAt) return startChallenge(user.id);
  await clearSignInFailures(input.email);
  return finishSignIn(user, device, deviceCookie);
}

/** Counts a failed sign-in, and emails the owner if it locks the account. */
async function failSignIn(email: string, device: Device, user: User | null): Promise<void> {
  const { emailLocked } = await recordFailedSignIn(email, device.ipAddress);
  if (emailLocked && user) {
    // Not waited for, so a lock on an account takes as long as one on an unknown email.
    const userId = user.id;
    void queueEmail(
      () => sendJobOnce("email.account-locked", { userId }, { key: userId, seconds: LOCK_MINUTES * 60 }),
      "sign-in",
    );
  }
}

async function startChallenge(userId: string): Promise<TwoStepChallenge> {
  const challengeToken = newLinkToken();
  const expiresAt = new Date(Date.now() + CHALLENGE_MINUTES * 60_000);
  await db.signInChallenge.create({ data: { userId, tokenHash: hashLinkToken(challengeToken), expiresAt } });
  return { challengeToken, expiresAt };
}

/**
 * The second step of a sign-in: the challenge from signIn, and a code from the authenticator
 * app or a recovery code. A wrong one counts as a failed sign-in; a challenge allows 5, for
 * 5 minutes.
 */
export async function signInTwoStep(
  input: { challengeToken: string; code?: string | undefined; recoveryCode?: string | undefined },
  device: Device,
  deviceCookie: string | null = null,
): Promise<SignedIn & { deviceCookie: string }> {
  const expired = () => new HttpError(401, "This sign-in has expired. Please sign in again");
  const challenge = await db.signInChallenge.findUnique({
    where: { tokenHash: hashLinkToken(input.challengeToken) },
    include: { user: true },
  });
  if (!challenge || challenge.expiresAt <= new Date() || challenge.failures >= CHALLENGE_TRIES) throw expired();
  const { user } = challenge;
  await checkSignInAllowed(user.email, device.ipAddress);
  if (user.status !== "active") {
    throw new HttpError(403, `This account is ${user.status}`, { code: "ACCOUNT_DISABLED" });
  }

  if (!(await passesSecondStep(user, input))) {
    await db.signInChallenge.updateMany({ where: { id: challenge.id }, data: { failures: { increment: 1 } } });
    await failSignIn(user.email, device, user);
    throw input.code !== undefined
      ? fieldError("code", "is wrong or expired")
      : fieldError("recoveryCode", "is wrong or used");
  }
  // Whoever deletes the challenge first signs in with it.
  const { count } = await db.signInChallenge.deleteMany({ where: { id: challenge.id } });
  if (count === 0) throw expired();
  await clearSignInFailures(user.email);
  return finishSignIn(user, device, deviceCookie);
}

/** Starts the session, and emails the owner if the device is new. */
async function finishSignIn(user: User, device: Device, deviceCookie: string | null): Promise<SignedIn & { deviceCookie: string }> {
  const { sessionId, ...signedIn } = await startSession(user, device);
  const known = await recognizeDevice(user.id, deviceCookie);
  if (known.announce) {
    const userId = user.id;
    const at = new Date().toISOString();
    await queueEmail(() => sendJob("email.new-sign-in", { userId, sessionId, at }), "sign-in");
  }
  return { ...signedIn, deviceCookie: known.cookie };
}

/**
 * The user behind an access token, or null if its session was signed out or has
 * expired. Throws if the account isn't active. Every signed-in request runs this query.
 */
export async function userForSession(claims: AccessClaims): Promise<User | null> {
  const session = await db.session.findUnique({
    where: { id: claims.sessionId },
    select: { userId: true, expiresAt: true, user: true },
  });
  if (!session || session.userId !== claims.userId || session.expiresAt <= new Date()) return null;
  if (session.user.status !== "active") {
    throw new HttpError(403, `This account is ${session.user.status}`, { code: "ACCOUNT_DISABLED" });
  }
  return session.user;
}

async function startSession(user: User, device: Device): Promise<SignedIn & { sessionId: string }> {
  const tokenSecret = newTokenSecret();
  const session = await db.session.create({
    data: { userId: user.id, tokenSecret, expiresAt: sessionExpiry(user.kind), ...device },
  });
  return { user, sessionId: session.id, ...tokensFor(user, session, session.generation) };
}

function tokensFor(
  user: User,
  session: { id: string; tokenSecret: Uint8Array; expiresAt: Date },
  generation: number,
): Tokens {
  return {
    accessToken: signAccessToken({ userId: user.id, sessionId: session.id, staff: user.kind === "staff" }),
    refreshToken: makeRefreshToken(session.id, generation, session.tokenSecret),
    sessionExpiresAt: session.expiresAt,
  };
}

/**
 * How long the previous refresh token still works after a refresh. Two tabs can refresh
 * with the same token at the same moment; the slower one gets the new token too, instead
 * of being taken for a thief.
 */
export const REFRESH_GRACE_MS = 10_000;

const signInAgain = () => new HttpError(401, "Your session has ended. Please sign in again");

/**
 * Swaps a refresh token for a new one and a new access token, and keeps a member's session
 * going for another 30 days (a staff session still ends 12 hours after signing in). An older token of the session coming back means someone
 * has a copy of it, so every session of that user is ended.
 */
export async function refresh(token: string): Promise<Tokens> {
  const presented = readRefreshToken(token);
  if (!presented) throw signInAgain();
  const session = await db.session.findUnique({ where: { id: presented.sessionId }, include: { user: true } });
  // Not made by this server for this session: junk, or a session that is gone. Not
  // evidence of theft, so nothing else changes.
  if (!session || !refreshTokenIsGenuine(presented, session.tokenSecret)) throw signInAgain();

  const now = new Date();
  if (session.expiresAt <= now) {
    await db.session.deleteMany({ where: { id: session.id } });
    throw signInAgain();
  }
  if (session.user.status !== "active") {
    throw new HttpError(403, `This account is ${session.user.status}`, { code: "ACCOUNT_DISABLED" });
  }

  if (presented.generation === session.generation) {
    const next = session.generation + 1;
    const expiresAt = session.user.kind === "staff" ? session.expiresAt : sessionExpiry(session.user.kind, now);
    // Only if no other refresh moved the session on since it was read.
    const { count } = await db.session.updateMany({
      where: { id: session.id, generation: session.generation },
      data: { generation: next, refreshedAt: now, expiresAt },
    });
    if (count === 1) return tokensFor(session.user, { ...session, expiresAt }, next);
    // Another refresh with this token just won; this one is now the slower tab.
    return refresh(token);
  }

  const justReplaced =
    presented.generation === session.generation - 1 && now.getTime() - session.refreshedAt.getTime() < REFRESH_GRACE_MS;
  if (justReplaced) return tokensFor(session.user, session, session.generation);

  if (presented.generation < session.generation) {
    await db.session.deleteMany({ where: { userId: session.userId } });
    logger.warn(
      { userId: session.userId, sessionId: session.id },
      "An old refresh token was used again, so it was copied; every session of the user was ended",
    );
    throw signInAgain();
  }
  // A generation the session hasn't reached: impossible without the server's key.
  throw signInAgain();
}

/** Ends one session. Its access tokens stop working at once (see userForSession). */
export async function signOut(sessionId: string): Promise<void> {
  await db.session.deleteMany({ where: { id: sessionId } });
}
