import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../env.js";

/*
 * The two tokens a signed-in client holds.
 *
 * - Access token: a JWT, valid for 15 minutes, sent as `Authorization: Bearer <token>`.
 *   It names the user, the session and whether the user is staff.
 * - Refresh token: valid while its session is (30 days from the last refresh), kept in
 *   an httpOnly cookie and swapped for a new one at every refresh.
 *
 * A refresh token is `<session id>.<generation>.<signature>`. The generation counts the
 * session's refreshes; the signature is an HMAC of both, keyed by a server key and the
 * session's own random secret. So the database never holds a usable token (a stolen copy
 * of it can't make one), yet the server can check any generation: an old one coming back
 * means the token was copied, and every session of that user is ended.
 *
 * Both keys are derived from JWT_SECRET; changing it signs everybody out.
 */

export const ACCESS_TOKEN_SECONDS = 15 * 60;
export const SESSION_DAYS = 30;

const ISSUER = "ai-recruiter";
const AUDIENCE = "ai-recruiter-api";

/** A separate key for each use, so one kind of token can never pass for the other. */
const deriveKey = (use: string) => Buffer.from(hkdfSync("sha256", env.JWT_SECRET, "", `ai-recruiter ${use}`, 32));
const accessKey = deriveKey("access tokens");
const refreshKey = deriveKey("refresh tokens");

export interface AccessClaims {
  userId: string;
  sessionId: string;
  staff: boolean;
}

export function signAccessToken({ userId, sessionId, staff }: AccessClaims): string {
  return jwt.sign({ sid: sessionId, staff }, accessKey, {
    algorithm: "HS256",
    subject: userId,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: ACCESS_TOKEN_SECONDS,
  });
}

const claimsSchema = z.object({ sub: z.uuid(), sid: z.uuid(), staff: z.boolean() });

/** The claims of a valid, unexpired access token, or null for anything else. */
export function verifyAccessToken(token: string): AccessClaims | null {
  try {
    // Only HS256: a token naming another algorithm (or "none") is refused.
    const payload = jwt.verify(token, accessKey, { algorithms: ["HS256"], issuer: ISSUER, audience: AUDIENCE });
    const claims = claimsSchema.safeParse(payload);
    return claims.success ? { userId: claims.data.sub, sessionId: claims.data.sid, staff: claims.data.staff } : null;
  } catch {
    return null;
  }
}

/** The random secret a new session keeps for its refresh tokens. */
export const newTokenSecret = () => randomBytes(32);

function signature(sessionId: string, generation: number, tokenSecret: Uint8Array): Buffer {
  return createHmac("sha256", refreshKey).update(tokenSecret).update(`${sessionId}.${generation}`).digest();
}

export function makeRefreshToken(sessionId: string, generation: number, tokenSecret: Uint8Array): string {
  return `${sessionId}.${generation}.${signature(sessionId, generation, tokenSecret).toString("base64url")}`;
}

export interface RefreshToken {
  sessionId: string;
  generation: number;
  signature: Buffer;
}

const REFRESH_TOKEN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(0|[1-9][0-9]{0,8})\.([\w-]{43})$/;

/** Splits a refresh token into its parts, or returns null if it isn't shaped like one. */
export function readRefreshToken(token: string): RefreshToken | null {
  const match = REFRESH_TOKEN.exec(token);
  if (!match) return null;
  const [, sessionId = "", generation = "", sig = ""] = match;
  return { sessionId, generation: Number(generation), signature: Buffer.from(sig, "base64url") };
}

/** Whether the token was made by this server for this session (any generation). */
export function refreshTokenIsGenuine(token: RefreshToken, tokenSecret: Uint8Array): boolean {
  const expected = signature(token.sessionId, token.generation, tokenSecret);
  return expected.length === token.signature.length && timingSafeEqual(expected, token.signature);
}

/*
 * Email links (verification now; password reset and email change later): a random token
 * in the link, and only its SHA-256 in the database. A fast hash is enough here, because
 * the token is 32 random bytes, far too many to guess.
 */

export const newLinkToken = () => randomBytes(32).toString("base64url");

export const hashLinkToken = (token: string) => createHash("sha256").update(token).digest("hex");

/*
 * Invitation links: `<invitation id>.<HMAC of the id>`, keyed by a server key. Nothing is
 * stored, so the database holds no usable link, and every email for one invitation (a
 * retried send, a resend) carries the same working link. Cancelling the invitation, or
 * its expiry, ends it.
 */

const invitationKey = deriveKey("invitation links");
const INVITATION_TOKEN = /^([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

const invitationSignature = (invitationId: string) => createHmac("sha256", invitationKey).update(invitationId).digest();

export function invitationToken(invitationId: string): string {
  return `${invitationId}.${invitationSignature(invitationId).toString("base64url")}`;
}

/** The invitation id in a token this server made; null for anything else. */
export function invitationIdOf(token: string): string | null {
  const match = INVITATION_TOKEN.exec(token);
  if (!match) return null;
  const [, invitationId = "", sig = ""] = match;
  const given = Buffer.from(sig, "base64url");
  const expected = invitationSignature(invitationId);
  return given.length === expected.length && timingSafeEqual(given, expected) ? invitationId : null;
}

/*
 * Domain verification codes: 6 digits computed from the verification's id with a server
 * key, so nothing usable is stored and a retried email carries the same code. Five wrong
 * tries end a code, so guessing one is a 1 in 200,000 chance.
 */

const domainCodeKey = deriveKey("domain verification codes");

export function domainCode(verificationId: string): string {
  const mac = createHmac("sha256", domainCodeKey).update(verificationId).digest();
  return String(mac.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/** Whether `code` is the one for this verification, compared in constant time. */
export function domainCodeMatches(verificationId: string, code: string): boolean {
  const expected = Buffer.from(domainCode(verificationId));
  const given = Buffer.from(code);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
