import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as lifecycle from "../controllers/job-lifecycle.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { jobBody, jobParams } from "../schemas/jobs.schema.js";
import { cannotChangeJob, jobNotFound } from "./jobs.routes.js";

/** Moving a job through its life, under /v1/accounts/:accountId/jobs/:jobId. */
export const jobLifecycleRouter = Router({ mergeParams: true });

const editors = [requireAuth, requireAccountPermission("jobs.create")];

jobLifecycleRouter.post("/publish", ...editors, lifecycle.publishJob);
jobLifecycleRouter.post("/withdraw", ...editors, lifecycle.withdrawJob);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];

export const jobLifecyclePaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs/{jobId}/publish": {
    post: {
      tags,
      summary: "Publish a draft",
      description:
        "For the owner and admins, and the job's lead. The job goes live at once (`published`), or to staff review first (`pending_review`) for unverified accounts and individuals, domestic jobs, and jobs whose text asks applicants for money. A job without a deadline gets one 30 days ahead when it goes live. No body.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job, now `published` or `pending_review`.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse(
          "CannotPublish",
          "`JOB_INCOMPLETE`: the job needs more before it can be published; `details` lists each field, such as `description` (at least 100 characters), `categoryId`, `employmentType`, `workArrangement`, `locationIds` (unless remote), `externalUrl` (for external jobs) or `deadline` (passed). `CONFLICT`: the job isn't a draft, or an unverified account already has 5 jobs live or waiting for review.",
        ),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/withdraw": {
    post: {
      tags,
      summary: "Take a job out of review",
      description: "For the owner and admins, and the job's lead. A job waiting for review goes back to draft, to change it and publish again. No body.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job, now a `draft`.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse("NotInReview", "The job isn't waiting for review: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
};
