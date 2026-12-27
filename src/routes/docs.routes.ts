import { z } from "zod";
import { createDocument, type ZodOpenApiPathsObject } from "zod-openapi";
import { errorResponses, jsonResponse } from "../lib/openapi.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../lib/pagination.js";

const description = `Backend for AI Recruiter.

- **Errors** always look like \`{ "error": { "code", "message", "details", "requestId" } }\`
  (the \`Error\` schema). Act on \`code\`, which never changes; \`message\` can be shown to people.
- **Every response** has an \`X-Request-Id\` header. Errors repeat it as \`requestId\`.
- **Ids** are UUIDv7s. Anything else in an id's place is refused with \`VALIDATION_FAILED\`.
- **Lists** return \`{ "data": [...], "nextCursor": "..." }\`, newest first. Pass
  \`?cursor=<nextCursor>\` for the next page, and \`?limit=\` for the page size (default
  ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE}). \`nextCursor\` is \`null\` on the last page.`;

/** What GET /health returns. The route itself is in app.ts. */
export const healthBody = z.object({ status: z.literal("ok") });

const systemPaths: ZodOpenApiPathsObject = {
  "/health": {
    get: {
      tags: ["System"],
      summary: "Check that the server and the database work",
      description: "For the host's health checks. It sits outside `/v1` and isn't logged.",
      responses: {
        200: jsonResponse("The server and the database work.", healthBody),
        500: errorResponses.internalError,
      },
    },
  },
};

/**
 * The OpenAPI document for the whole API, built once at startup from the Zod schemas.
 * Each feature adds the paths it exports from its routes file, such as `...jobsPaths`.
 */
export const openApiDocument = createDocument({
  openapi: "3.1.0",
  info: { title: "AI Recruiter API", version: "v1", description },
  tags: [{ name: "System", description: "Health checks and API documentation." }],
  paths: { ...systemPaths },
});
