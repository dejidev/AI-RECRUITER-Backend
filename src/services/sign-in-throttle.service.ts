import { createHash } from "node:crypto";
import { ipKeyGenerator } from "express-rate-limit";
import { env } from "../env.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";

/*
 * Failed sign-ins, counted per email address and per IP address. A few failures are free;
 * after that each try must wait longer than the last (1, 2, 4, 8... seconds, at most a
 * minute), and at the limit sign-in is locked for 15 minutes. A count starts again after
 * 15 minutes without a failure. Unknown emails are counted the same way, so a lock reveals
 * nothing about who has an account. Tries are refused before the password is checked, so a
 * locked account can't be guessed at.
 */

export interface Limits {
  /** Failures before tries must wait. */
  free: number;
  /** The failure that locks sign-in. */
  lockAt: number;
}

/** An email gets few tries: guessing one person's password is the attack. */
export const EMAIL_LIMITS: Limits = { free: 5, lockAt: 10 };
/** An IP address gets more, because many people share one mobile network address. */
export const IP_LIMITS: Limits = { free: 20, lockAt: 50 };
/** How long a lock lasts, and how long without a failure before a count starts again. */
export const LOCK_MINUTES = 15;
const LOCK_MS = LOCK_MINUTES * 60_000;
const MAX_WAIT_SECONDS = 60;

/** The table keeps a hash, not the address. */
const emailKey = (email: string) => `email:${createHash("sha256").update(email, "utf8").digest("hex")}`;
/** IPv6 addresses are counted by their /56 network, as one person can have a whole block. */
const ipKey = (ip: string) => `ip:${ipKeyGenerator(ip)}`;

/**
 * The counts that apply to a sign-in. The IP address count follows RATE_LIMIT like the other
 * per-IP limits, so tests (all from one address) don't lock each other out.
 */
function countsFor(email: string, ip: string | null) {
  const counts = [{ key: emailKey(email), limits: EMAIL_LIMITS }];
  if (ip && env.RATE_LIMIT === "on") counts.push({ key: ipKey(ip), limits: IP_LIMITS });
  return counts;
}

export interface Count {
  failures: number;
  lastFailureAt: Date;
  lockedUntil: Date | null;
}

/** How many seconds until the next try is allowed (0: now), and whether it is a lock. */
export function waitFor(count: Count, limits: Limits, now = Date.now()): { seconds: number; locked: boolean } {
  if (now - count.lastFailureAt.getTime() >= LOCK_MS) return { seconds: 0, locked: false };
  if (count.lockedUntil && count.lockedUntil.getTime() > now) {
    return { seconds: Math.ceil((count.lockedUntil.getTime() - now) / 1000), locked: true };
  }
  if (count.failures < limits.free) return { seconds: 0, locked: false };
  const waitMs = Math.min(2 ** (count.failures - limits.free), MAX_WAIT_SECONDS) * 1000;
  return { seconds: Math.max(0, Math.ceil((count.lastFailureAt.getTime() + waitMs - now) / 1000)), locked: false };
}

/** Throws 429 with Retry-After if this email or IP address must wait before trying again. */
export async function checkSignInAllowed(email: string, ip: string | null): Promise<void> {
  const counts = countsFor(email, ip);
  const rows = await db.signInThrottle.findMany({ where: { key: { in: counts.map((c) => c.key) } } });
  let seconds = 0;
  let locked = false;
  for (const { key, limits } of counts) {
    const row = rows.find((r) => r.key === key);
    if (!row) continue;
    const wait = waitFor(row, limits);
    seconds = Math.max(seconds, wait.seconds);
    locked ||= wait.locked;
  }
  if (seconds === 0) return;
  const message = locked
    ? `Too many failed sign-ins, so signing in is paused for ${Math.ceil(seconds / 60)} minutes. You can set a new password with "Forgot password" instead`
    : `Too many failed sign-ins. Please wait ${seconds} seconds before trying again`;
  throw new HttpError(429, message, { retryAfterSeconds: seconds });
}

/**
 * Counts a failed sign-in for the email and the IP address, in one statement each so that
 * tries at the same moment are all counted. Returns whether this failure locked the email.
 */
export async function recordFailedSignIn(email: string, ip: string | null): Promise<{ emailLocked: boolean }> {
  // The app's clock, not the database's, as the checks use it too.
  const now = new Date();
  const startsAgainBefore = new Date(now.getTime() - LOCK_MS);
  const lockedUntil = new Date(now.getTime() + LOCK_MS);
  let emailLocked = false;
  for (const { key, limits } of countsFor(email, ip)) {
    const [row] = await db.$queryRaw<{ failures: number }[]>`
      INSERT INTO "SignInThrottle" AS t ("key", "failures", "lastFailureAt", "lockedUntil")
      VALUES (${key}, 1, ${now}::timestamptz, NULL)
      ON CONFLICT ("key") DO UPDATE SET
        "failures" = CASE WHEN t."lastFailureAt" <= ${startsAgainBefore}::timestamptz THEN 1 ELSE t."failures" + 1 END,
        "lastFailureAt" = ${now}::timestamptz,
        "lockedUntil" = CASE
          WHEN (CASE WHEN t."lastFailureAt" <= ${startsAgainBefore}::timestamptz THEN 1 ELSE t."failures" + 1 END) >= ${limits.lockAt}::int
          THEN ${lockedUntil}::timestamptz
          ELSE NULL
        END
      RETURNING "failures"`;
    if (limits === EMAIL_LIMITS && row?.failures === limits.lockAt) emailLocked = true;
  }
  return { emailLocked };
}

/** Starts the email's count again: after signing in, or setting a new password. */
export async function clearSignInFailures(email: string): Promise<void> {
  await db.signInThrottle.deleteMany({ where: { key: emailKey(email) } });
}
