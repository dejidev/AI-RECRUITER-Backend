import { z } from "zod";

/**
 * A record id, as sent in a URL or a request body. Every id is a UUIDv7 created by
 * the database, so anything else can't match a record and is refused straight away
 * with VALIDATION_FAILED, before any query runs.
 */
export const id = z.uuid({ version: "v7", message: "must be a valid id" });

/** Route parameters for paths such as /v1/jobs/:id. */
export const idParams = z.object({ id });
