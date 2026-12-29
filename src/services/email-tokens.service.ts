import type { EmailTokenPurpose } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { hashLinkToken, newLinkToken } from "../lib/tokens.js";

/*
 * Single-use tokens for email links. The token goes in the email; the database keeps its
 * hash, the address it was sent to and when it expires. A new token doesn't cancel older
 * ones (a retried send mustn't break a link already delivered); using any one deletes it
 * and the user's other tokens for the same purpose.
 */

const HOUR_MS = 60 * 60 * 1000;

/**
 * Makes a token for the user's current address, and returns it for the link. Email changes
 * also give `newEmail`.
 */
export async function createEmailToken(
  user: { id: string; email: string },
  purpose: EmailTokenPurpose,
  hours: number,
  newEmail?: string,
): Promise<string> {
  const token = newLinkToken();
  await db.emailToken.create({
    data: {
      userId: user.id,
      purpose,
      tokenHash: hashLinkToken(token),
      email: user.email,
      newEmail: newEmail ?? null,
      expiresAt: new Date(Date.now() + hours * HOUR_MS),
    },
  });
  return token;
}

/**
 * The token's row if it works: not unknown, for another purpose, expired, used, or sent to
 * an address the account no longer has.
 */
async function usableToken(token: string, purpose: EmailTokenPurpose) {
  const row = await db.emailToken.findUnique({
    where: { tokenHash: hashLinkToken(token) },
    select: {
      tokenHash: true,
      userId: true,
      purpose: true,
      email: true,
      newEmail: true,
      expiresAt: true,
      user: { select: { email: true } },
    },
  });
  if (!row || row.purpose !== purpose || row.expiresAt <= new Date() || row.user.email !== row.email) return null;
  return row;
}

/** Whose a token is, without using it: null if it wouldn't work (see useEmailToken). */
export async function peekEmailToken(
  token: string,
  purpose: EmailTokenPurpose,
): Promise<{ userId: string; email: string; newEmail: string | null } | null> {
  const row = await usableToken(token, purpose);
  return row && { userId: row.userId, email: row.email, newEmail: row.newEmail };
}

/**
 * Uses a token: returns whose it is and the address it was sent to, or null if it is
 * unknown, for another purpose, expired, already used, or the account's address has
 * changed since it was sent. Each token works once, even if used twice at the same moment.
 */
export async function useEmailToken(
  token: string,
  purpose: EmailTokenPurpose,
): Promise<{ userId: string; email: string; newEmail: string | null } | null> {
  const row = await usableToken(token, purpose);
  if (!row) return null;

  // Whoever deletes it first has used it.
  const { count } = await db.emailToken.deleteMany({ where: { tokenHash: row.tokenHash } });
  if (count === 0) return null;
  await db.emailToken.deleteMany({ where: { userId: row.userId, purpose } });
  return { userId: row.userId, email: row.email, newEmail: row.newEmail };
}
