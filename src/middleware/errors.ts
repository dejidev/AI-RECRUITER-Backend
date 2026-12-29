import type { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { HttpError } from "../lib/http.js";
import { reportError } from "../lib/sentry.js";

export const notFound: RequestHandler = () => {
  throw new HttpError(404, "Not found");
};

/**
 * Turns anything thrown into the standard error response:
 * { error: { code, message, details, requestId } }. `details` only appears when there is
 * something to list, such as the invalid fields. `requestId` matches the X-Request-Id header.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const error = toHttpError(err);
  if (error.status >= 500) {
    // The request logger writes this on the request's line, with its id and the stack.
    res.err = err instanceof Error ? err : new Error(String(err));
    // Only unexpected errors go to Sentry; 4xx answers are the client's to fix.
    reportError(err, { request_id: String(req.id) });
  }
  if (error.retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(error.retryAfterSeconds));
  res.status(error.status).json({
    error: { code: error.code, message: error.message, details: error.details, requestId: req.id },
  });
};

function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ field: i.path.join(".") || null, message: i.message }));
    const message = err.issues
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return new HttpError(400, message, { code: "VALIDATION_FAILED", details });
  }

  if (err instanceof multer.MulterError) {
    return err.code === "LIMIT_FILE_SIZE"
      ? new HttpError(413, "Resume must be 5 MB or smaller", { code: "FILE_TOO_LARGE" })
      : new HttpError(400, err.message, { code: "INVALID_UPLOAD" });
  }

  // Errors from express.json(), such as malformed JSON or a body over the size limit.
  if (isClientHttpError(err)) {
    if (err.type === "entity.parse.failed") {
      return new HttpError(400, "The request body is not valid JSON", { code: "INVALID_JSON" });
    }
    if (err.type === "entity.too.large") {
      return new HttpError(413, "The request body is too large", { code: "PAYLOAD_TOO_LARGE" });
    }
    return new HttpError(err.status, "Invalid request body");
  }

  // Anything else is a bug or an outage: never send its details to the client.
  return new HttpError(500, "Something went wrong");
}

/** A 4xx error that the library marked as safe to describe to the client. */
function isClientHttpError(err: unknown): err is { status: number; type?: string } {
  if (typeof err !== "object" || err === null) return false;
  const { expose, status } = err as { expose?: unknown; status?: unknown };
  return expose === true && typeof status === "number" && status >= 400 && status < 500;
}
