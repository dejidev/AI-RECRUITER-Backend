import { rateLimit } from "express-rate-limit";
import { env } from "../env.js";
import { HttpError } from "../lib/http.js";

export const limit = (max: number, minutes: number) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => env.RATE_LIMIT === "off",
    // Through the error handler, so the response has the standard error format.
    handler: (_req, _res, next) => next(new HttpError(429, "Too many requests. Please try again later.")),
  });

/**
 * For the public job board: generous, as many people on Nigerian mobile networks share one IP
 * address. One limit across its pages. A frontend rendering pages on its own server sends every
 * request from one address; give it a way past this before launch (docs/PROGRESS.md).
 */
export const publicReads = limit(600, 1);
