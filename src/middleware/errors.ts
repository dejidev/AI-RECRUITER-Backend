import type { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { HttpError } from "../lib/http.js";

export const notFound: RequestHandler = () => {
  throw new HttpError(404, "Not Found");
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);

  let status = 500;
  let message = "Something went wrong";
  if (err instanceof HttpError) {
    ({ status, message } = err);
  } else if (err instanceof ZodError) {
    status = 400;
    message = err.issues
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
  } else if (err instanceof multer.MulterError) {
    const tooLarge = err.code === "LIMIT_FILE_SIZE";
    status = tooLarge ? 413 : 400;
    message = tooLarge ? "Resume must be 5 MB or smaller" : err.message;
  } else if (err?.expose === true && err.status >= 400 && err.status < 500) {
    // Body-parser errors such as malformed JSON
    status = err.status;
    message = "Invalid request body";
  } else {
    // The request logger writes this on the request's line, with its id and the stack.
    res.err = err;
  }
  res.status(status).json({ status_code: status, status: "error", message });
};
