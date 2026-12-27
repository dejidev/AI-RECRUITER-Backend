import type { Response } from "express";

/**
 * Stable error codes. The frontend acts on these, never on the message, so a message
 * can be reworded without breaking anything. Add new codes here as features need them.
 */
export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_FAILED"
  | "INVALID_JSON"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "GONE"
  | "PAYLOAD_TOO_LARGE"
  | "FILE_TOO_LARGE"
  | "INVALID_UPLOAD"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

/** The code used when a thrown error doesn't name one. */
const CODE_FOR_STATUS: Partial<Record<number, ErrorCode>> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  410: "GONE",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "RATE_LIMITED",
};

/**
 * Throw from any handler or service. The error middleware turns it into
 * { error: { code, message, details, requestId } } with this status.
 */
export class HttpError extends Error {
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(
    readonly status: number,
    message: string,
    options: { code?: ErrorCode; details?: unknown } = {},
  ) {
    super(message);
    this.code =
      options.code ?? CODE_FOR_STATUS[status] ?? (status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST");
    this.details = options.details;
  }
}

/** The prototype's success envelope: { status_code, status, ...body }. New /v1 endpoints return the resource itself. */
export function ok(res: Response, body: Record<string, unknown>, status = 200) {
  res.status(status).json({ status_code: status, status: "success", ...body });
}
