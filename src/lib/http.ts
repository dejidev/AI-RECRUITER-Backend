/**
 * Stable error codes. The frontend acts on these, never on the message, so a message
 * can be reworded without breaking anything. Add new codes here as features need them;
 * the API docs list them from here too.
 */
export const ERROR_CODES = [
  "BAD_REQUEST",
  "VALIDATION_FAILED",
  "INVALID_JSON",
  "UNAUTHENTICATED",
  "INVALID_CREDENTIALS",
  "ACCOUNT_DISABLED",
  "INVALID_TOKEN",
  "EMAIL_ALREADY_VERIFIED",
  "CAPTCHA_FAILED",
  "FORBIDDEN",
  "TWO_STEP_REQUIRED",
  "NOT_FOUND",
  "CONFLICT",
  "JOB_INCOMPLETE",
  "GONE",
  "PAYLOAD_TOO_LARGE",
  "FILE_TOO_LARGE",
  "INVALID_UPLOAD",
  "UNSUPPORTED_MEDIA_TYPE",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** One item in an error's `details`: which field is wrong (null if none), and why. */
export interface ErrorDetail {
  field: string | null;
  message: string;
}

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
/** A 400 on one field, the way schema checks report it. */
export function fieldError(field: string, message: string): HttpError {
  return new HttpError(400, `${field}: ${message}`, { code: "VALIDATION_FAILED", details: [{ field, message }] });
}

export class HttpError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetail[] | undefined;
  /** Sent as the Retry-After header: seconds to wait before trying again. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    readonly status: number,
    message: string,
    options: { code?: ErrorCode; details?: ErrorDetail[]; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.code =
      options.code ?? CODE_FOR_STATUS[status] ?? (status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST");
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
