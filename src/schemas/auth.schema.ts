import { z } from "zod";
import { ACCESS_TOKEN_SECONDS } from "../lib/tokens.js";
import { meBody, name } from "./me.schema.js";
import { authenticatorCode, oneCode, recoveryCode } from "./two-step.schema.js";

/** An email address, trimmed and lowercased, so one address always means one account. */
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("must be a valid email address").max(254, "must be 254 characters or fewer"))
  .meta({ format: "email", maxLength: 254, example: "ada@example.com" });

/**
 * A new password. Length is what counts, so no mix of symbols and digits is required. The
 * other rules need the email or a lookup, so services/passwords.service.ts checks them.
 */
export const newPassword = z
  .string()
  .min(10, "must be at least 10 characters")
  .max(128, "must be 128 characters or fewer")
  .meta({
    format: "password",
    example: "correct horse battery",
    description:
      "10 to 128 characters. Refused if it has appeared in a data breach (checked with Have I Been Pwned, which never sees the password) or contains the part of the email before the @.",
  });

/** The token from the Cloudflare Turnstile widget on the form. */
export const captchaToken = z
  .string()
  .min(1, "is required")
  .max(2048, "must be 2048 characters or fewer")
  .optional()
  .meta({
    description:
      "The token from the Cloudflare Turnstile widget on the form. Required whenever the server checks CAPTCHAs, as it does in production. A token works once, within 5 minutes.",
  });

export const signUpBody = z.strictObject({ name, email, password: newPassword, captchaToken });

export const signInBody = z.strictObject({
  email,
  // No length rule beyond the maximum: the check is whether it matches.
  password: z.string().min(1, "is required").max(128, "must be 128 characters or fewer").meta({ format: "password" }),
});

/** An answer that is only a message, such as sign-up's. */
export const messageBody = z.strictObject({ message: z.string() }).meta({ id: "Message" });

export const SIGN_UP_MESSAGE = "Thanks for signing up. Check your email to confirm your address.";

export const verifyEmailBody = z.strictObject({
  token: z.string().min(1, "is required").max(256, "is too long").meta({
    description: "The `token` from the link in the email: `<FRONTEND_URL>/verify-email?token=...`.",
  }),
});

export const RESEND_MESSAGE = "A new link is on its way. It expires in 24 hours.";

export const forgotPasswordBody = z.strictObject({ email, captchaToken });

export const FORGOT_PASSWORD_MESSAGE =
  "If an account uses this email address, a link to set a new password is on its way. It expires in 1 hour.";

export const resetPasswordBody = z.strictObject({
  token: z.string().min(1, "is required").max(256, "is too long").meta({
    description: "The `token` from the link in the email: `<FRONTEND_URL>/reset-password?token=...`.",
  }),
  password: newPassword,
});

/** A new access token. The refresh token comes separately, in a cookie. */
export const accessTokenBody = z
  .strictObject({
    accessToken: z.string().meta({ description: "Send as `Authorization: Bearer <accessToken>`." }),
    tokenType: z.literal("Bearer"),
    expiresIn: z.literal(ACCESS_TOKEN_SECONDS).meta({ description: "Seconds until the access token expires." }),
  })
  .meta({ id: "AccessToken" });

export const signedInBody = accessTokenBody.extend({ user: meBody }).meta({ id: "SignedIn" });

/** Sign-in's answer when two-step is on: the password was right, and a code is needed. */
export const twoStepChallengeBody = z
  .strictObject({
    challengeToken: z.string().meta({
      description: "Send it with a code to `/v1/auth/sign-in/two-step`. Works once, for 5 minutes, and allows 5 wrong codes.",
    }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "TwoStepChallenge" });

export const signInTwoStepBody = z
  .strictObject({
    challengeToken: z.string().min(1, "is required").max(256, "is too long"),
    code: authenticatorCode.optional(),
    recoveryCode: recoveryCode.optional(),
  })
  .refine(...oneCode);

export const changeEmailBody = z.strictObject({
  password: z.string().min(1, "is required").max(128, "must be 128 characters or fewer").meta({ format: "password" }),
  newEmail: email,
});

export const CHANGE_EMAIL_MESSAGE =
  "Check the new address for a link to confirm it. It expires in 24 hours, and your email address changes when it's opened.";

export const confirmEmailChangeBody = z.strictObject({
  token: z.string().min(1, "is required").max(256, "is too long").meta({
    description: "The `token` from the link in the email: `<FRONTEND_URL>/confirm-email-change?token=...`.",
  }),
});

export const undoEmailChangeBody = z.strictObject({
  token: z.string().min(1, "is required").max(256, "is too long").meta({
    description: "The `token` from the link in the email: `<FRONTEND_URL>/undo-email-change?token=...`.",
  }),
});

export const changePasswordBody = z.strictObject({
  // No length rule beyond the maximum: the check is whether it matches.
  currentPassword: z.string().min(1, "is required").max(128, "must be 128 characters or fewer").meta({ format: "password" }),
  newPassword,
});
