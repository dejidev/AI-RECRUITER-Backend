import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "../env.js";

/*
 * Encrypting secrets the server must read back, such as authenticator secrets: AES-256-GCM
 * with ENCRYPTION_KEY. Each value says what it is (`context`, such as "two-step secret for
 * <user id>"), and decrypting needs the same words, so a value copied to another row or
 * column won't decrypt. Stored as "v1.<base64url of iv, tag and ciphertext>"; the version
 * leaves room for a new key later.
 */

const key = Buffer.from(env.ENCRYPTION_KEY, "base64");

export function encrypt(plaintext: Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

/** Throws if the value was changed, or encrypted with another key or context. */
export function decrypt(value: string, context: string): Buffer {
  const [version, data = ""] = value.split(".");
  if (version !== "v1") throw new Error(`unknown encryption version: ${version}`);
  const bytes = Buffer.from(data, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)).setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

/** A key for one use, derived from ENCRYPTION_KEY, such as for hashing recovery codes. */
export function derivedKey(use: string): Buffer {
  return Buffer.from(hkdfSync("sha256", key, "", `ai-recruiter ${use}`, 32));
}
