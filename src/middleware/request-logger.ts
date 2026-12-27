import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { pinoHttp } from "pino-http";
import { logger } from "../lib/logger.js";

// An id sent by a client or proxy is reused only if it is short and plain,
// so nobody can write odd text into the logs through it.
const SAFE_ID = /^[\w.-]{1,64}$/;

const pathOf = (req: Request) => (req.originalUrl ?? req.url ?? "").split("?")[0];

/**
 * Logs one line per request (method, path, status, time taken) and gives every
 * request an id, sent back in the X-Request-Id header and repeated in error bodies.
 * Bodies, headers and query strings are never logged: they can hold passwords,
 * tokens or personal data.
 */
export const requestLogger = pinoHttp<Request, Response>({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers["x-request-id"];
    const id = typeof incoming === "string" && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader("X-Request-Id", id);
    return id;
  },
  // The host calls /health every few seconds; logging it would drown everything else.
  autoLogging: { ignore: (req) => req.url === "/health" },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },
  customSuccessMessage: (req, res, ms) => `${req.method} ${pathOf(req)} ${res.statusCode} ${Math.round(ms)}ms`,
  customErrorMessage: (req, res, err) => `${req.method} ${pathOf(req)} ${res.statusCode} ${err.message}`,
  serializers: {
    req: (req: { id: unknown; method: string; url: string }) => ({
      id: req.id,
      method: req.method,
      path: req.url.split("?")[0],
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
  },
});
