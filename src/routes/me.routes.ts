import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as me from "../controllers/me.controller.js";
import { errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { meBody, updateMeBody } from "../schemas/me.schema.js";

/**
 * /v1/me: the signed-in user's own account. Sign-in is checked route by route, because
 * some later ones (such as confirming an email change from its link) are public.
 */
export const meRouter = Router();

meRouter.get("/", requireAuth, me.getMe);
meRouter.patch("/", requireAuth, me.updateMe);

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
};
