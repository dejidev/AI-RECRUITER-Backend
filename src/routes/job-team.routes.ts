import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as team from "../controllers/job-team.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { jobTeamBody, setJobTeamBody } from "../schemas/job-team.schema.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { cannotChangeJob, jobNotFound } from "./jobs.routes.js";

/** A job's team, under /v1/accounts/:accountId/jobs/:jobId/team. */
export const jobTeamRouter = Router({ mergeParams: true });

jobTeamRouter.get("/", requireAuth, requireAccountPermission("account.read"), team.listJobTeam);
jobTeamRouter.put("/", requireAuth, requireAccountPermission("jobs.create"), team.setJobTeam);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];

export const jobTeamPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs/{jobId}/team": {
    get: {
      tags,
      summary: "A job's team",
      description:
        "For anyone who can see the job. The team is the members who work on the job without leading it: they see it but don't edit it.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job's team, by name.", jobTeamBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
    put: {
      tags,
      summary: "Set a job's team",
      description:
        "For the owner and admins, and the lead hiring manager who leads the job. Replaces the team: team members and lead hiring managers in the account, at most 50. Removing a member from the account takes them off every team; a member who becomes an admin leaves every team, and one who becomes the job's lead leaves its team. Answers the team afterwards.",
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: setJobTeamBody } } },
      responses: {
        200: jsonResponse("The job's team, by name.", jobTeamBody),
        400: errorResponse(
          "InvalidJobTeam",
          "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` names the id, such as `memberIds.2` for someone who isn't a member here, is the owner or an admin, or leads the job.",
        ),
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
  },
};
