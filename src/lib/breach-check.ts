import { createHash } from "node:crypto";
import { env } from "../env.js";
import { logger } from "./logger.js";

/*
 * Whether a password is in Have I Been Pwned's list of passwords seen in data breaches
 * (https://haveibeenpwned.com/API/v3#PwnedPasswords). Only the first 5 characters of the
 * password's SHA-1 hash leave the server; the service answers with every hash starting with
 * them, padded with fake entries so the answer's size gives nothing away, and the match is
 * made here.
 */

export interface BreachChecker {
  /** true if breached, false if not, null if the service couldn't be reached. */
  isBreached(password: string): Promise<boolean | null>;
}

export function pwnedPasswords(baseUrl: string, timeoutMs = 3_000): BreachChecker {
  return {
    async isBreached(password) {
      const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
      const prefix = hash.slice(0, 5);
      const suffix = hash.slice(5);
      try {
        const res = await fetch(`${baseUrl}/range/${prefix}`, {
          headers: { "Add-Padding": "true", "User-Agent": "ai-recruiter-api" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return null;
        for (const line of (await res.text()).split("\n")) {
          const [lineSuffix, count] = line.trim().split(":");
          // Padding entries have a count of 0.
          if (lineSuffix === suffix && Number(count) > 0) return true;
        }
        return false;
      } catch {
        return null;
      }
    },
  };
}

/** The checker the app uses: Have I Been Pwned, unless BREACH_CHECK=off. */
export const breachChecker: BreachChecker =
  env.BREACH_CHECK === "on" ? pwnedPasswords(env.PWNED_PASSWORDS_URL) : { isBreached: async () => false };

if (env.BREACH_CHECK === "off") {
  logger.warn("BREACH_CHECK=off: new passwords are not checked against breached passwords");
}
