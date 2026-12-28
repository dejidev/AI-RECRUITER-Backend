import { z } from "zod";
import type { ZodOpenApiResponseObject } from "zod-openapi";
import { errorBody } from "../schemas/common.schema.js";

/*
 * Building blocks for the API docs. Each feature's routes file describes its own paths
 * with these, next to its router, and routes/docs.routes.ts gathers them into one
 * OpenAPI document. Schemas come from schemas/, the same ones that check requests.
 */

/** Sent on every response by middleware/request-logger.ts. */
export const requestIdHeaders = z.object({
  "X-Request-Id": z.string().meta({
    description:
      "Identifies this request in the server's logs. Send your own (letters, digits, `.`, `_` or `-`, up to 64) to have it reused.",
    header: { id: "X-Request-Id" },
  }),
});

/** A JSON response, with the X-Request-Id header every response has. */
export function jsonResponse(description: string, schema: z.ZodType): ZodOpenApiResponseObject {
  return { description, headers: requestIdHeaders, content: { "application/json": { schema } } };
}

/** An error response. The id makes it appear once in the docs, referenced by each route. */
export function errorResponse(id: string, description: string): ZodOpenApiResponseObject {
  return { ...jsonResponse(description, errorBody), id };
}

/** The error responses most routes share. Routes add their own for other codes. */
export const errorResponses = {
  captchaUnavailable: errorResponse(
    "CaptchaUnavailable",
    "The CAPTCHA can't be checked right now, because Cloudflare can't be reached: `SERVICE_UNAVAILABLE`. Try again in a minute.",
  ),
  validationFailed: errorResponse(
    "ValidationFailed",
    "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` lists the fields that are wrong.",
  ),
  unauthenticated: errorResponse(
    "Unauthenticated",
    "No access token, or it is invalid or expired, or its session has ended: `UNAUTHENTICATED`. Get a new access token from `POST /v1/auth/refresh`, or sign in again.",
  ),
  accountDisabled: errorResponse("AccountDisabled", "The account is suspended or banned: `ACCOUNT_DISABLED`."),
  notFound: errorResponse("NotFound", "The path or the record doesn't exist: `NOT_FOUND`."),
  rateLimited: errorResponse("RateLimited", "Too many requests. Try again later: `RATE_LIMITED`."),
  internalError: errorResponse(
    "InternalError",
    "Something went wrong on the server: `INTERNAL_ERROR`. No details are sent; quote the `requestId` when reporting it.",
  ),
};
