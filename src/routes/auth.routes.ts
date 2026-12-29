import { Router } from "express";
import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as auth from "../controllers/auth.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import {
  accessTokenBody,
  forgotPasswordBody,
  resetPasswordBody,
  signedInBody,
  signInBody,
  signInTwoStepBody,
  messageBody,
  twoStepChallengeBody,
  signUpBody,
  verifyEmailBody,
} from "../schemas/auth.schema.js";

/** /v1/auth: signing up, in and out. Limits are per IP address. */
export const authRouter = Router();

authRouter.post("/sign-up", limit(20, 60), auth.signUp);
authRouter.post("/sign-in", limit(30, 15), auth.signIn);
authRouter.post("/sign-in/two-step", limit(30, 15), auth.signInTwoStep);
// Generous: every open tab refreshes, and many people can share one mobile network address.
authRouter.post("/refresh", limit(300, 15), auth.refresh);
authRouter.post("/sign-out", requireAuth, auth.signOut);
authRouter.post("/sign-out-everywhere", requireAuth, auth.signOutEverywhere);
authRouter.post("/verify-email", limit(30, 15), auth.verifyEmail);
// Each account can also ask only once a minute (the service checks).
authRouter.post("/verify-email/resend", limit(10, 60), requireAuth, auth.resendVerificationEmail);
// Each account also gets at most one reset email a minute (the service checks).
authRouter.post("/forgot-password", limit(10, 60), auth.forgotPassword);
authRouter.post("/reset-password", limit(30, 15), auth.resetPassword);

const json = (schema: z.ZodType) => ({ content: { "application/json": { schema } } });

const setsRefreshCookie = requestIdHeaders.extend({
  "Set-Cookie": z.string().meta({
    description: `The refresh token: \`${auth.REFRESH_COOKIE}=<token>; Path=${auth.REFRESH_COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict\`, for 30 days. Browsers keep it and send it only to the refresh endpoint.`,
  }),
});

const setsSignInCookies = requestIdHeaders.extend({
  "Set-Cookie": z.string().meta({
    description: `Two cookies. The refresh token: \`${auth.REFRESH_COOKIE}=<token>; Path=${auth.REFRESH_COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict\`, for 30 days, sent only to the refresh endpoint. And the device cookie: \`${auth.DEVICE_COOKIE}=<random>; Path=${auth.DEVICE_COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict\`, for a year, which lets sign-in recognise this browser, so a sign-in from a new one emails the owner.`,
  }),
});

const retryAfter = requestIdHeaders.extend({
  "Retry-After": z.string().meta({
    description: "Seconds to wait before trying again.",
    header: { id: "Retry-After" },
  }),
});

const clearsRefreshCookie = requestIdHeaders.extend({
  "Set-Cookie": z.string().meta({ description: "Removes the refresh token cookie." }),
});

export const authPaths: ZodOpenApiPathsObject = {
  "/v1/auth/sign-up": {
    post: {
      tags: ["Auth"],
      summary: "Create an account",
      description:
        "Gives the same answer whether or not the email already has an account, so nobody can use it to find out who has one. It doesn't sign in: call sign-in next.",
      requestBody: { required: true, ...json(signUpBody) },
      responses: {
        202: jsonResponse(
          "Accepted. A new account gets an email with a link to confirm the address; if the address already had an account, its owner is told instead.",
          messageBody,
        ),
        400: errorResponse(
          "SignUpInvalid",
          "The request is invalid: `VALIDATION_FAILED` or `INVALID_JSON`, with `details` listing the fields that are wrong. A password that breaks a rule is refused on the `password` field, the same way whether or not the email has an account. A missing, forged, used or expired CAPTCHA token is `CAPTCHA_FAILED`: reset the widget and try again.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
        503: errorResponses.captchaUnavailable,
      },
    },
  },
  "/v1/auth/sign-in": {
    post: {
      tags: ["Auth"],
      summary: "Sign in with email and password",
      description:
        "Starts a session on this device. Returns an access token and the user, and sets the refresh token cookie. If the account has two-step verification on, a right password answers `202` with a challenge instead: send it with a code from the authenticator app to `/v1/auth/sign-in/two-step`. Staff must turn two-step on: until they do, their staff tools answer `TWO_STEP_REQUIRED`. Staff sessions end 12 hours after signing in.",
      requestBody: { required: true, ...json(signInBody) },
      responses: {
        200: { ...jsonResponse("Signed in.", signedInBody), headers: setsSignInCookies },
        202: jsonResponse("The password is right, and two-step verification needs a code. Nothing is signed in yet.", twoStepChallengeBody),
        400: errorResponses.validationFailed,
        401: errorResponse(
          "InvalidCredentials",
          "Wrong email or password: `INVALID_CREDENTIALS`. The same answer whether or not the email has an account.",
        ),
        403: errorResponse(
          "SignInRefused",
          "The password is right but the account is suspended or banned: `ACCOUNT_DISABLED`.",
        ),
        429: {
          ...errorResponse(
            "SignInPaused",
            "`RATE_LIMITED`: too many requests, or too many failed sign-ins for this email or from this IP address. After 5 failures for an email each try waits longer (1, 2, 4... seconds); after 10, signing in is paused for 15 minutes and the account's owner is emailed. Unknown emails are counted the same way. Wait for `Retry-After`, or reset the password, which ends the pause.",
          ),
          headers: retryAfter,
        },
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/sign-in/two-step": {
    post: {
      tags: ["Auth"],
      summary: "Finish signing in with a two-step code",
      description:
        "The second step, after sign-in answered `202`: the challenge, and either the code the authenticator app shows now or one of the recovery codes (which emails the owner, with how many are left). Signs in as sign-in does. A wrong code counts as a failed sign-in for the email, so enough of them pause signing in, as wrong passwords do. A challenge works once, for 5 minutes, and allows 5 wrong codes.",
      requestBody: { required: true, ...json(signInTwoStepBody) },
      responses: {
        200: { ...jsonResponse("Signed in.", signedInBody), headers: setsSignInCookies },
        400: errorResponse(
          "TwoStepCodeRefused",
          "`VALIDATION_FAILED`: the code is malformed, wrong or expired (on `code`), the recovery code is wrong or used (on `recoveryCode`), or both or neither were sent. Ask again and retry.",
        ),
        401: errorResponse(
          "TwoStepChallengeExpired",
          "`UNAUTHENTICATED`: the challenge is unknown, used, expired or out of tries. Start again from the password.",
        ),
        403: errorResponses.accountDisabled,
        429: { ...errorResponse("TwoStepPaused", "`RATE_LIMITED`, as for sign-in."), headers: retryAfter },
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/refresh": {
    post: {
      tags: ["Auth"],
      summary: "Get a new access token",
      description: `Sends no body: browsers send the refresh token cookie by themselves (call with \`credentials: "include"\`). Returns a new access token and replaces the cookie with a new refresh token, valid for another 30 days.

Each refresh token works once. If an old one is used again, someone has a copy, so every session of that user is ended. Two calls with the same token within 10 seconds (such as two tabs at once) both get the new token.

When the token is refused (\`401\` or \`403\`), the cookie is removed.`,
      security: [{ refreshCookie: [] }],
      responses: {
        200: { ...jsonResponse("A new access token. The cookie holds the new refresh token.", accessTokenBody), headers: setsRefreshCookie },
        401: {
          ...errorResponse(
            "SessionEnded",
            "No refresh token, or it isn't valid any more (signed out, expired or used twice): `UNAUTHENTICATED`. Sign in again.",
          ),
          headers: clearsRefreshCookie,
        },
        403: errorResponses.accountDisabled,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/verify-email": {
    post: {
      tags: ["Auth"],
      summary: "Confirm an email address",
      description:
        "The link in the verification email opens the frontend's `/verify-email` page, which sends its `token` here. Each link works once, for 24 hours, and only while the account still has the address it was sent to. No sign-in needed.",
      requestBody: { required: true, ...json(verifyEmailBody) },
      responses: {
        204: { description: "The address is confirmed.", headers: requestIdHeaders },
        400: errorResponse(
          "VerifyEmailRefused",
          "No token (`VALIDATION_FAILED`), or the link is unknown, used or expired (`INVALID_TOKEN`): ask for a new one.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/verify-email/resend": {
    post: {
      tags: ["Auth"],
      summary: "Send a new verification email",
      description:
        "Emails a new link to the signed-in user's address. Earlier links keep working until they expire. Once a minute at most per account (counted by the clock).",
      security: [{ bearerAuth: [] }],
      responses: {
        202: jsonResponse("The email is on its way.", messageBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        409: errorResponse("EmailAlreadyVerified", "The address is confirmed already: `EMAIL_ALREADY_VERIFIED`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/forgot-password": {
    post: {
      tags: ["Auth"],
      summary: "Ask for a password reset link",
      description:
        "Emails a link to set a new password, if the address has an account. Gives the same answer either way, so nobody can use it to find out who has an account. At most one email a minute per account; asking again sooner gets the same answer and sends nothing.",
      requestBody: { required: true, ...json(forgotPasswordBody) },
      responses: {
        202: jsonResponse("Accepted. If the address has an account, the email is on its way.", messageBody),
        400: errorResponse(
          "ForgotPasswordInvalid",
          "The request is invalid (`VALIDATION_FAILED` or `INVALID_JSON`), or the CAPTCHA token is missing, forged, used or expired (`CAPTCHA_FAILED`).",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
        503: errorResponses.captchaUnavailable,
      },
    },
  },
  "/v1/auth/reset-password": {
    post: {
      tags: ["Auth"],
      summary: "Set a new password with a reset link",
      description:
        "The link in the reset email opens the frontend's `/reset-password` page, which sends its `token` here with the new password. Each link works once, for 1 hour. Every device is signed out, the address counts as confirmed, and the owner gets an email saying the password changed. It doesn't sign in: call sign-in next.",
      requestBody: { required: true, ...json(resetPasswordBody) },
      responses: {
        204: { description: "The password is changed and every session has ended.", headers: requestIdHeaders },
        400: errorResponse(
          "ResetPasswordRefused",
          "The password breaks a rule (`VALIDATION_FAILED` on `password`; the link still works, so ask for another password), or the link is unknown, used or expired (`INVALID_TOKEN`): ask for a new one.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/sign-out-everywhere": {
    post: {
      tags: ["Auth"],
      summary: "Sign out of every device",
      description:
        "Ends every session of the signed-in user, this one included. All their access and refresh tokens stop working at once. To sign out one other device, use `DELETE /v1/me/sessions/{sessionId}`.",
      security: [{ bearerAuth: [] }],
      responses: {
        204: { description: "Signed out everywhere.", headers: clearsRefreshCookie },
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/sign-out": {
    post: {
      tags: ["Auth"],
      summary: "Sign out of this device",
      description: "Ends the session the access token belongs to. Its access and refresh tokens stop working at once.",
      security: [{ bearerAuth: [] }],
      responses: {
        204: { description: "Signed out.", headers: clearsRefreshCookie },
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
};
