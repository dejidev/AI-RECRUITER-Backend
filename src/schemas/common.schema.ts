import { z } from "zod";
import { ERROR_CODES } from "../lib/http.js";

/**
 * A record id, as sent in a URL or a request body. Every id is a UUIDv7 created by
 * the database, so anything else can't match a record and is refused straight away
 * with VALIDATION_FAILED, before any query runs.
 */
export const id = z.uuid({ version: "v7", message: "must be a valid id" }).meta({
  description: "A UUIDv7 id. Ids sort by creation time.",
  example: "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e",
});

/** Route parameters for paths such as /v1/jobs/:id. */
export const idParams = z.object({ id });

/**
 * The body of every error response, as `middleware/errors.ts` sends it. The API docs
 * show it as the `Error` schema, and the error tests check real responses against it.
 * Strict, so a field the server sends but the docs don't list fails those tests.
 */
export const errorBody = z
  .strictObject({
    error: z.strictObject({
      code: z.enum(ERROR_CODES).meta({
        description: "What went wrong, as a stable code. Act on this, not on the message.",
      }),
      message: z.string().meta({
        description: "What went wrong, in words that can be shown to people.",
      }),
      details: z
        .array(
          z.strictObject({
            field: z.string().nullable().meta({
              description: "The field that is wrong, such as `email` or `address.city`; null if none.",
            }),
            message: z.string(),
          }),
        )
        .optional()
        .meta({ description: "Only present when there is something to list, such as invalid fields." }),
      requestId: z.string().meta({
        description: "The same value as the `X-Request-Id` header. Quote it when reporting a problem.",
      }),
    }),
  })
  .meta({
    id: "Error",
    example: {
      error: {
        code: "VALIDATION_FAILED",
        message: "email: Please enter a valid email",
        details: [{ field: "email", message: "Please enter a valid email" }],
        requestId: "73474318-9b36-46ef-8876-aff44b369886",
      },
    },
  });
