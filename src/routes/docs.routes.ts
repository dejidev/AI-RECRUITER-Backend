import { Router, type RequestHandler } from "express";
import swaggerUi from "swagger-ui-express";
import { z } from "zod";
import { createDocument, type ZodOpenApiPathsObject } from "zod-openapi";
import { HttpError } from "../lib/http.js";
import { errorResponses, jsonResponse } from "../lib/openapi.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../lib/pagination.js";
import { accountsPaths } from "./accounts.routes.js";
import { adminJobPaths } from "./admin-jobs.routes.js";
import { publicJobPaths } from "./public-jobs.routes.js";
import { adminPaths } from "./admin.routes.js";
import { authPaths } from "./auth.routes.js";
import { mePaths } from "./me.routes.js";
import { metaPaths } from "./meta.routes.js";
import { clientPaths } from "./clients.routes.js";
import { jobLifecyclePaths } from "./job-lifecycle.routes.js";
import { jobTeamPaths } from "./job-team.routes.js";
import { jobPaths } from "./jobs.routes.js";
import { joinRequestPaths } from "./join-requests.routes.js";
import { pipelineTemplatePaths } from "./pipeline-template.routes.js";
import { questionPaths } from "./questions.routes.js";
import { stagePaths } from "./stages.routes.js";
import { teamPaths } from "./team.routes.js";

const description = `Backend for AI Recruiter.

- **Errors** always look like \`{ "error": { "code", "message", "details", "requestId" } }\`
  (the \`Error\` schema). Act on \`code\`, which never changes; \`message\` can be shown to people.
- **Every response** has an \`X-Request-Id\` header. Errors repeat it as \`requestId\`.
- **Ids** are UUIDv7s. Anything else in an id's place is refused with \`VALIDATION_FAILED\`.
- **Lists** return \`{ "data": [...], "nextCursor": "..." }\`, newest first. Pass
  \`?cursor=<nextCursor>\` for the next page, and \`?limit=\` for the page size (default
  ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE}). \`nextCursor\` is \`null\` on the last page.
- **Signing in** returns an access token: send it as \`Authorization: Bearer <token>\`. It lasts
  15 minutes; \`POST /v1/auth/refresh\` gets a new one with the refresh token cookie. Call the
  API with \`credentials: "include"\` so browsers keep and send that cookie.
- **Forms open to anyone** (sign-up) need a Cloudflare Turnstile CAPTCHA: put the widget on the
  form and send its token as \`captchaToken\`. A refused token is \`CAPTCHA_FAILED\`: reset the
  widget so the person can try again.`;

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
  tags: [
    { name: "System", description: "Health checks." },
    { name: "Auth", description: "Signing up, in and out." },
    { name: "Me", description: "The signed-in user's own account." },
    { name: "Hiring accounts", description: "Companies, agencies and individuals that hire, and their members." },
    { name: "Team", description: "Members, roles, invitations, leaving and transferring ownership." },
    { name: "Join requests", description: "Asking to join a company or agency, and answering." },
    { name: "Agency clients", description: "The companies an agency hires for." },
    { name: "Jobs", description: "A hiring account's jobs, from draft to closed." },
    { name: "Job board", description: "Open jobs and employers' pages, for everyone: no sign-in." },
    { name: "Lists", description: "Categories, locations and skill names for job forms and search filters." },
    { name: "Admin", description: "Tools for platform staff. Each needs a staff permission." },
  ],
  paths: { ...systemPaths, ...authPaths, ...mePaths, ...accountsPaths, ...teamPaths, ...joinRequestPaths, ...clientPaths, ...pipelineTemplatePaths, ...jobPaths, ...jobLifecyclePaths, ...stagePaths, ...questionPaths, ...jobTeamPaths, ...publicJobPaths, ...metaPaths, ...adminPaths, ...adminJobPaths },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "The access token from sign-in or refresh. It lasts 15 minutes.",
      },
      refreshCookie: {
        type: "apiKey",
        in: "cookie",
        name: "refresh_token",
        description: "The refresh token cookie that sign-in sets. Browsers send it only to `POST /v1/auth/refresh`.",
      },
    },
  },
});

/**
 * GET /v1/openapi.json, the document itself (the frontend can generate its API client
 * from it), and GET /v1/docs/, a Swagger UI page that reads it. Swagger UI's files are
 * served from node_modules, so the page needs no CDN and works under helmet's strict
 * Content Security Policy.
 */
export const docsRouter = Router();

docsRouter.get("/openapi.json", (_req, res) => {
  res.json(openApiDocument);
});

/**
 * The files the page uses. Swagger UI's package also holds a demo page and an OAuth
 * helper; anything not listed here answers 404 instead.
 */
const PAGE_FILES = new Set([
  "/",
  "/swagger-ui-init.js",
  "/swagger-ui-bundle.js",
  "/swagger-ui-standalone-preset.js",
  "/swagger-ui.css",
  "/favicon-32x32.png",
  "/favicon-16x16.png",
]);

const onlyThePage: RequestHandler = (req, res, next) => {
  if (!PAGE_FILES.has(req.path)) throw new HttpError(404, "Not found");
  // The page loads its files by relative paths, which only work from /v1/docs/.
  // The redirect target is fixed, so nothing from the request is echoed back.
  if (req.path === "/" && !req.originalUrl.split("?")[0]!.endsWith("/")) return res.redirect("docs/");
  next();
};

docsRouter.use(
  "/docs",
  onlyThePage,
  swaggerUi.serve,
  swaggerUi.setup(undefined, {
    customSiteTitle: "AI Recruiter API docs",
    // Relative to /v1/docs/. Fixed, so a ?url= in the address can't load another document.
    swaggerUrl: "../openapi.json",
    // Don't send the document to swagger.io's online validator.
    swaggerOptions: { validatorUrl: null },
  }),
);
