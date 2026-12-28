import { z } from "zod";
import { ACCESS_TOKEN_SECONDS } from "../lib/tokens.js";
import { meBody, name } from "./me.schema.js";

/** An email address, trimmed and lowercased, so one address always means one account. */
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("must be a valid email address").max(254, "must be 254 characters or fewer"))
  .meta({ format: "email", maxLength: 254, example: "ada@example.com" });

/** A new password. Length is what counts, so no mix of symbols and digits is required. */
export const newPassword = z
  .string()
  .min(10, "must be at least 10 characters")
  .max(128, "must be 128 characters or fewer")
  .meta({ format: "password", example: "correct horse battery" });

export const signUpBody = z.strictObject({ name, email, password: newPassword });

export const signInBody = z.strictObject({
  email,
  // No length rule beyond the maximum: the check is whether it matches.
  password: z.string().min(1, "is required").max(128, "must be 128 characters or fewer").meta({ format: "password" }),
});

/** Sign-up's answer, the same whether or not the address already had an account. */
export const signUpAcceptedBody = z.strictObject({ message: z.string() });

export const SIGN_UP_MESSAGE = "Thanks for signing up. Check your email to confirm your address.";

/** A new access token. The refresh token comes separately, in a cookie. */
export const accessTokenBody = z
  .strictObject({
    accessToken: z.string().meta({ description: "Send as `Authorization: Bearer <accessToken>`." }),
    tokenType: z.literal("Bearer"),
    expiresIn: z.literal(ACCESS_TOKEN_SECONDS).meta({ description: "Seconds until the access token expires." }),
  })
  .meta({ id: "AccessToken" });

export const signedInBody = accessTokenBody.extend({ user: meBody }).meta({ id: "SignedIn" });
