import { rateLimit } from "express-rate-limit";
import { env } from "../env.js";

export const limit = (max: number, minutes: number) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => env.RATE_LIMIT === "off",
    message: {
      status_code: 429,
      status: "error",
      message: "Too many requests. Please try again later.",
    },
  });
