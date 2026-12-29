import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/*
 * Authenticator app codes (TOTP, RFC 6238): six digits from an HMAC-SHA1 of the shared secret
 * and the number of 30-second steps since 1970. The settings every authenticator app
 * assumes, so the QR code needn't name them.
 */

export const STEP_SECONDS = 30;
const DIGITS = 6;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A new secret: 20 random bytes, the size RFC 4226 recommends. */
export function newTotpSecret(): Buffer {
  return randomBytes(20);
}

/** Base32 without padding, as authenticator apps expect secrets. */
export function base32(bytes: Buffer): string {
  let out = "";
  let value = 0;
  let bits = 0;
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** The code for one step (RFC 4226's HOTP). */
export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

export function stepAt(time: Date): number {
  return Math.floor(time.getTime() / 1000 / STEP_SECONDS);
}

/**
 * The step a code is right for, allowing one step either side for a slow phone clock or a
 * code typed just as it changed, or null. Steps up to `usedStep` are skipped, so a code
 * that worked once never works again.
 */
export function matchingStep(secret: Buffer, code: string, now: Date, usedStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  let found: number | null = null;
  // Check every step, so the time taken doesn't say which one matched.
  for (const step of [current - 1, current, current + 1]) {
    if (usedStep !== null && step <= usedStep) continue;
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code)) && found === null) found = step;
  }
  return found;
}

/** The link a QR code holds, for an authenticator app to add the account. */
export function otpauthUrl(secret: Buffer, accountName: string, issuer = "AI Recruiter"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}`;
}
