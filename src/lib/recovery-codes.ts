import { createHmac, randomInt } from "node:crypto";
import { derivedKey } from "./encryption.js";

/*
 * Recovery codes: 10 characters (about 50 bits), shown as "xxxxx-xxxxx", from an alphabet
 * without look-alikes (no i, l, o, 0 or 1). Typed back, case, spaces and dashes don't count.
 */

export const RECOVERY_CODE_COUNT = 10;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const LENGTH = 10;
const key = derivedKey("recovery codes");

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    let code = "";
    for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

/** The code as stored: an HMAC in hex, or null if it can't be a recovery code. */
export function hashRecoveryCode(typed: string): string | null {
  const code = typed.toLowerCase().replace(/[\s-]/g, "");
  if (code.length !== LENGTH || [...code].some((c) => !ALPHABET.includes(c))) return null;
  return createHmac("sha256", key).update(code).digest("hex");
}
