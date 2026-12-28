import { Router } from "express";
import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as auth from "../controllers/auth.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import {
  accessTokenBody,
  signedInBody,
  signInBody,
  signUpAcceptedBody,
  signUpBody,
} from "../schemas/auth.schema.js";

/** /v1/auth: signing up, in and out. Limits are per IP address. */
export const authRouter = Router();

authRouter.post("/sign-up", limit(20, 60), auth.signUp);
authRouter.post("/sign-in", limit(30, 15), auth.signIn);
// Generous: every open tab refreshes, and many people can share one mobile network address.
authRouter.post("/refresh", limit(300, 15), auth.refresh);
authRouter.post("/sign-out", requireAuth, auth.signOut);

const json = (schema: z.ZodType) => ({ content: { "application/json": { schema } } });

const setsRefreshCookie = requestIdHeaders.extend({
  "Set-Cookie": z.string().meta({
    description: `The refresh token: \`${auth.REFRESH_COOKIE}=<token>; Path=${auth.REFRESH_COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict\`, for 30 days. Browsers keep it and send it only to the refresh endpoint.`,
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
        202: jsonResponse("Accepted. The account exists now, unless the address already had one.", signUpAcceptedBody),
        400: errorResponses.validationFailed,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/auth/sign-in": {
    post: {
      tags: ["Auth"],
      summary: "Sign in with email and password",
      description:
        "Starts a session on this device. Returns an access token and the user, and sets the refresh token cookie.",
      requestBody: { required: true, ...json(signInBody) },
      responses: {
        200: { ...jsonResponse("Signed in.", signedInBody), headers: setsRefreshCookie },
        400: errorResponses.validationFailed,
        401: errorResponse(
          "InvalidCredentials",
          "Wrong email or password: `INVALID_CREDENTIALS`. The same answer whether or not the email has an account.",
        ),
        403: errorResponse(
          "SignInRefused",
          "The password is right but the account can't sign in: `ACCOUNT_DISABLED` (suspended or banned), or `FORBIDDEN` (staff, until two-step verification is built).",
        ),
        429: errorResponses.rateLimited,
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
