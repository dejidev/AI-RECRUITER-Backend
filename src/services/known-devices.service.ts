import { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { hashLinkToken, newLinkToken } from "../lib/tokens.js";

/*
 * Browsers each account has signed in from. A browser carries a random device cookie, set
 * at sign-in; the table keeps its hash for each account that signed in with it. A sign-in
 * from a browser the account hasn't used should be announced to the owner, except the
 * account's very first, so signing in after sign-up sends nothing.
 */

const COOKIE_SHAPE = /^[\w-]{43}$/;

/**
 * Records that the user signed in from this browser. Returns the cookie value to keep (the
 * same one, or a new one if it had none or a malformed one) and whether to tell the owner.
 */
export async function recognizeDevice(userId: string, cookie: string | null): Promise<{ cookie: string; announce: boolean }> {
  const value = cookie && COOKIE_SHAPE.test(cookie) ? cookie : newLinkToken();
  const deviceHash = hashLinkToken(value);
  const { count } = await db.knownDevice.updateMany({ where: { userId, deviceHash }, data: { lastSeenAt: new Date() } });
  if (count > 0) return { cookie: value, announce: false };

  const hadDevices = (await db.knownDevice.findFirst({ where: { userId }, select: { userId: true } })) !== null;
  try {
    await db.knownDevice.create({ data: { userId, deviceHash } });
  } catch (err) {
    // The same browser signing in twice at once: the other sign-in recorded it.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return { cookie: value, announce: false };
    throw err;
  }
  return { cookie: value, announce: hadDevices };
}
