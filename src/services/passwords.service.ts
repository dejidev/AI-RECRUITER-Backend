import { breachChecker } from "../lib/breach-check.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";

/*
 * The rules for a new password, beyond its length (10 to 128 characters, checked by the
 * schema): not one seen in a data breach, and not containing the email's name. Used by
 * sign-up, password reset and password change.
 */

/** Throws VALIDATION_FAILED on `field` if the password breaks a rule. */
export async function checkNewPassword(password: string, email: string, field = "password"): Promise<void> {
  const refuse = (message: string) =>
    new HttpError(400, `${field}: ${message}`, { code: "VALIDATION_FAILED", details: [{ field, message }] });

  // The part before @, if long enough to be a real word rather than chance.
  const name = email.split("@")[0]?.toLowerCase() ?? "";
  if (name.length >= 4 && password.toLowerCase().includes(name)) {
    throw refuse("must not contain the first part of your email address");
  }

  const breached = await breachChecker.isBreached(password);
  if (breached === null) {
    // An outage elsewhere shouldn't stop people signing up, so the password is allowed.
    logger.warn("The breach check couldn't reach Have I Been Pwned, so a new password was allowed unchecked");
  }
  if (breached) {
    throw refuse("has appeared in a data breach, so it's easy to guess. Please choose another");
  }
}
