import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as stages from "../controllers/stages.controller.js";
import { errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { jobStageListBody } from "../schemas/stages.schema.js";
import { jobNotFound } from "./jobs.routes.js";

/** A job's stages, under /v1/accounts/:accountId/jobs/:jobId/stages. */
export const stagesRouter = Router({ mergeParams: true });

stagesRouter.get("/", requireAuth, requireAccountPermission("account.read"), stages.listStages);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];

export const stagePaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs/{jobId}/stages": {
    get: {
      tags,
      summary: "A job's stages",
      description:
        "For anyone who can see the job. A job starts with a copy of its account's pipeline template; changing the template later doesn't change it.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job's stages, in order.", jobStageListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
  },
};
