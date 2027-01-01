import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import { z } from "zod";
import * as jobs from "../controllers/admin-jobs.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { requireStaff } from "../middleware/staff.js";
import { adminJobBody, adminJobParams, reviewQueueBody, reviewQueueQuery } from "../schemas/admin-jobs.schema.js";

/** Jobs for staff, under /v1/admin/jobs: the review queue and its decisions. */
export const adminJobsRouter = Router();

const moderators = [requireAuth, requireStaff("jobs.moderate")];

adminJobsRouter.get("/review-queue", ...moderators, jobs.listReviewQueue);
adminJobsRouter.get("/:jobId", ...moderators, jobs.getAdminJob);
adminJobsRouter.post("/:jobId/approve", ...moderators, jobs.approveJob);
adminJobsRouter.post("/:jobId/reject", ...moderators, jobs.rejectJob);

const staffOnly = { security: [{ bearerAuth: [] }] };
const tags = ["Admin"];
const notModerator = errorResponse(
  "ModeratorForbidden",
  "`FORBIDDEN` for a caller who isn't staff with `jobs.moderate`; `TWO_STEP_REQUIRED` for staff who haven't turned on two-step verification yet; `ACCOUNT_DISABLED` for a suspended account.",
);
const notWaiting = "The job isn't waiting for review";
const rejectBody = z
  .strictObject({
    reason: z.string().trim().min(1, "is required").max(1000, "must be 1000 characters or fewer").meta({
      description: "What the poster should change. They see it on the job, and it goes in the audit log.",
    }),
  })
  .meta({ id: "RejectJob" });

export const adminJobPaths: ZodOpenApiPathsObject = {
  "/v1/admin/jobs/review-queue": {
    get: {
      tags,
      summary: "Jobs waiting for review",
      description: "Oldest first, with why each needs a look. Needs `jobs.moderate`.",
      ...staffOnly,
      requestParams: { query: reviewQueueQuery },
      responses: {
        200: jsonResponse("The queue.", reviewQueueBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notModerator,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/admin/jobs/{jobId}": {
    get: {
      tags,
      summary: "A job, as staff see it",
      description: "Any job, whatever its status: every field, its screening questions, its poster, and what the scam check matched. Needs `jobs.moderate`.",
      ...staffOnly,
      requestParams: { path: adminJobParams },
      responses: {
        200: jsonResponse("The job.", adminJobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notModerator,
        404: errorResponses.notFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/admin/jobs/{jobId}/approve": {
    post: {
      tags,
      summary: "Approve a job",
      description:
        "A job waiting for review goes live, with a deadline 30 days ahead if it has none. Recorded in the audit log. Needs `jobs.moderate`. No body.",
      ...staffOnly,
      requestParams: { path: adminJobParams },
      responses: {
        200: jsonResponse("The job, now `published`.", adminJobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notModerator,
        404: errorResponses.notFound,
        409: errorResponse(
          "CannotApprove",
          `\`CONFLICT\`: ${notWaiting.toLowerCase()}, its hiring account isn't active, or its deadline has passed (send it back instead).`,
        ),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/admin/jobs/{jobId}/reject": {
    post: {
      tags,
      summary: "Send a job back to its poster",
      description:
        "A job waiting for review goes back to draft, with the reason as a note the poster sees on the job (`reviewNote`) until they publish again. Recorded in the audit log. Needs `jobs.moderate`.",
      ...staffOnly,
      requestParams: { path: adminJobParams },
      requestBody: { required: true, content: { "application/json": { schema: rejectBody } } },
      responses: {
        200: jsonResponse("The job, now a `draft`.", adminJobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notModerator,
        404: errorResponses.notFound,
        409: errorResponse("NotWaitingForReview", `${notWaiting}: \`CONFLICT\`.`),
        500: errorResponses.internalError,
      },
    },
  },
};
