import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as me from "../controllers/me.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import { changePasswordBody } from "../schemas/auth.schema.js";
import { meBody, updateMeBody } from "../schemas/me.schema.js";

/**
 * /v1/me: the signed-in user's own account. Sign-in is checked route by route, because
 * some later ones (such as confirming an email change from its link) are public.
 */
export const meRouter = Router();

meRouter.get("/", requireAuth, me.getMe);
meRouter.patch("/", requireAuth, me.updateMe);
// Limited, so a stolen access token can't be used to guess the current password.
meRouter.post("/change-password", limit(10, 15), requireAuth, me.changePassword);

const signedIn = {
  security: [{ bearerAuth: [] }],
};

export const mePaths: ZodOpenApiPathsObject = {
  "/v1/me": {
    get: {
      tags: ["Me"],
      summary: "The signed-in user",
      ...signedIn,
      responses: {
        200: jsonResponse("The signed-in user.", meBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
    patch: {
      tags: ["Me"],
      summary: "Change your name or phone number",
      description: "Send either field or both. A field left out stays as it is.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: updateMeBody } } },
      responses: {
        200: jsonResponse("The user, after the change.", meBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/change-password": {
    post: {
      tags: ["Me"],
      summary: "Change your password",
      description:
        "Needs the current password. The new one follows the same rules as at sign-up and must differ from the current one. This device stays signed in; every other device is signed out, and the owner gets an email saying the password changed.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: changePasswordBody } } },
      responses: {
        204: { description: "The password is changed.", headers: requestIdHeaders },
        400: errorResponse(
          "ChangePasswordRefused",
          "`VALIDATION_FAILED`: the current password is wrong (on `currentPassword`; not a 401, as the session is fine), or the new one breaks a rule (on `newPassword`).",
        ),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
