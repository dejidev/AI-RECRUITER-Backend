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

/** Makes a token for the user's current address, and returns it for the link. */
export async function createEmailToken(
  user: { id: string; email: string },
  purpose: EmailTokenPurpose,
  hours: number,
): Promise<string> {
  const token = newLinkToken();
  await db.emailToken.create({
    data: {
      userId: user.id,
      purpose,
      tokenHash: hashLinkToken(token),
      email: user.email,
      expiresAt: new Date(Date.now() + hours * HOUR_MS),
    },
  });
  return token;
}

/**
 * Uses a token: returns whose it is and the address it was sent to, or null if it is
 * unknown, for another purpose, expired, already used, or the account's address has
 * changed since it was sent. Each token works once, even if used twice at the same moment.
 */
export async function useEmailToken(
  token: string,
  purpose: EmailTokenPurpose,
): Promise<{ userId: string; email: string } | null> {
  const row = await db.emailToken.findUnique({
    where: { tokenHash: hashLinkToken(token) },
    select: { tokenHash: true, userId: true, purpose: true, email: true, expiresAt: true, user: { select: { email: true } } },
  });
  if (!row || row.purpose !== purpose || row.expiresAt <= new Date() || row.user.email !== row.email) return null;

  // Whoever deletes it first has used it.
  const { count } = await db.emailToken.deleteMany({ where: { tokenHash: row.tokenHash } });
  if (count === 0) return null;
  await db.emailToken.deleteMany({ where: { userId: row.userId, purpose } });
  return { userId: row.userId, email: row.email };
}
