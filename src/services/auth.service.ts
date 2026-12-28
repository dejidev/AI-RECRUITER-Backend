import { Prisma, type User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { type AccessClaims, makeRefreshToken, newTokenSecret, SESSION_DAYS, signAccessToken } from "../lib/tokens.js";

/** What a sign-in records about the device, for the device list. */
export interface Device {
  userAgent: string | null;
  ipAddress: string | null;
}

export interface SignedIn {
  user: User;
  accessToken: string;
  refreshToken: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const sessionExpiry = (from = new Date()) => new Date(from.getTime() + SESSION_DAYS * DAY_MS);

/**
 * Creates an account, unless the address already has one. Either way the caller gives
 * the same answer, so nobody can use sign-up to find out who has an account.
 */
export async function signUp(input: { name: string; email: string; password: string }): Promise<void> {
  // Hashing comes first in both cases, so both take as long.
  const passwordHash = await hashPassword(input.password);
  try {
    await db.user.create({ data: { name: input.name, email: input.email, passwordHash } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      // The address is taken. Nothing changes on that account; milestone 9 emails its
      // owner instead.
      return;
    }
    throw err;
  }
}

/** A real hash of nothing anyone knows, checked when the email is unknown. */
let dummyHash: Promise<string> | undefined;

/** Checks the email and password, then starts a session on this device. */
export async function signIn(input: { email: string; password: string }, device: Device): Promise<SignedIn> {
  const user = await db.user.findUnique({ where: { email: input.email } });
  // An unknown email still costs one password check, so the answer's timing doesn't
  // tell whether the address has an account.
  const matches = await verifyPassword(input.password, user?.passwordHash ?? (await (dummyHash ??= hashPassword(""))));
  if (!user || !matches) {
    throw new HttpError(401, "Wrong email or password", { code: "INVALID_CREDENTIALS" });
  }
  // Only said once the password is right, so it reveals nothing to a guesser.
  if (user.status !== "active") {
    throw new HttpError(403, `This account is ${user.status}`, { code: "ACCOUNT_DISABLED" });
  }
  // Staff must give an authenticator code at every sign-in, which arrives in milestone 12.
  if (user.kind === "staff") {
    throw new HttpError(403, "Staff accounts can't sign in yet");
  }
  return startSession(user, device);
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

async function startSession(user: User, device: Device): Promise<SignedIn> {
  const tokenSecret = newTokenSecret();
  const session = await db.session.create({
    data: { userId: user.id, tokenSecret, expiresAt: sessionExpiry(), ...device },
  });
  return {
    user,
    accessToken: signAccessToken({ userId: user.id, sessionId: session.id, staff: user.kind === "staff" }),
    refreshToken: makeRefreshToken(session.id, session.generation, tokenSecret),
  };
}
