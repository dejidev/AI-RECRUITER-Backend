import { pino } from "pino";
import { env } from "../env.js";

/**
 * The app's logger. By default it writes one JSON object per line, which hosting
 * dashboards can search. Locally, LOG_FORMAT=pretty prints short, coloured lines
 * instead (pino-pretty, a dev dependency).
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  // Never write secrets to the logs, even if they are passed in by mistake.
  redact: {
    paths: [
      "password",
      "*.password",
      "passwordHash",
      "*.passwordHash",
      "token",
      "*.token",
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[redacted]",
  },
  ...(env.LOG_FORMAT === "pretty" && {
    transport: {
      target: "pino-pretty",
      options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
    },
  }),
});
