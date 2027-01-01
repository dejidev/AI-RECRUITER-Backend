import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as lifecycle from "../controllers/job-lifecycle.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { closeJobBody, jobBody, jobParams } from "../schemas/jobs.schema.js";
import { cannotChangeJob, jobNotFound } from "./jobs.routes.js";

/** Moving a job through its life, under /v1/accounts/:accountId/jobs/:jobId. */
export const jobLifecycleRouter = Router({ mergeParams: true });

const editors = [requireAuth, requireAccountPermission("jobs.create")];

jobLifecycleRouter.post("/publish", ...editors, lifecycle.publishJob);
jobLifecycleRouter.post("/withdraw", ...editors, lifecycle.withdrawJob);
jobLifecycleRouter.post("/pause", ...editors, lifecycle.pauseJob);
jobLifecycleRouter.post("/resume", ...editors, lifecycle.resumeJob);
jobLifecycleRouter.post("/close", ...editors, lifecycle.closeJob);
jobLifecycleRouter.post("/duplicate", ...editors, lifecycle.duplicateJob);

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
  "/v1/accounts/{accountId}/jobs/{jobId}/pause": {
    post: {
      tags,
      summary: "Pause a live job",
      description:
        "For the owner and admins, and the job's lead. Takes a `published` job off the job board for now. It keeps its deadline, and still expires when the deadline passes. No body.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job, now `paused`.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse("NotLive", "The job isn't `published`: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/resume": {
    post: {
      tags,
      summary: "Resume a paused job",
      description: "For the owner and admins, and the job's lead. Puts a `paused` job back on the job board. No body.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job, `published` again.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse(
          "CannotResume",
          "`CONFLICT`: the job isn't `paused`. `JOB_INCOMPLETE`: its deadline has passed (`details` names `deadline`); choose a new one first.",
        ),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/close": {
    post: {
      tags,
      summary: "Close a job",
      description:
        "For the owner and admins, and the job's lead. Closes a `published` or `paused` job for good, saying why: someone was hired (`filled`) or no one will be (`cancelled`). A closed job doesn't change; duplicate it to post it again. Drafts are deleted instead, and jobs waiting for review withdrawn.",
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: closeJobBody } } },
      responses: {
        200: jsonResponse("The job, now `closed`, with `closedAt` and `closeReason`.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse("CannotClose", "The job isn't `published` or `paused`: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/duplicate": {
    post: {
      tags,
      summary: "Duplicate a job",
      description:
        "For the owner and admins, and the job's lead. Copies a job in any status into a new `draft`: its fields, locations, stages, screening questions and team, with the same lead and no deadline. How a closed or expired job is posted again. No body.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        201: jsonResponse("The new draft.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
  },
};
