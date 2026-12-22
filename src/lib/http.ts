import type { Response } from "express";

/** Throw from any handler; the error middleware turns it into a JSON response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The response envelope the frontend expects: { status_code, status, ...body }. */
export function ok(res: Response, body: Record<string, unknown>, status = 200) {
  res.status(status).json({ status_code: status, status: "success", ...body });
}
