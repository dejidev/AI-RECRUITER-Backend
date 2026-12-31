import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as jobs from "../controllers/jobs.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { createJobBody, jobBody, jobListBody, jobListQuery, jobParams, updateJobBody } from "../schemas/jobs.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/** A hiring account's jobs, under /v1/accounts/:accountId/jobs. */
export const jobsRouter = Router({ mergeParams: true });

jobsRouter.get("/", requireAuth, requireAccountPermission("account.read"), jobs.listJobs);
jobsRouter.post("/", requireAuth, requireAccountPermission("jobs.create"), jobs.createJob);
jobsRouter.get("/:jobId", requireAuth, requireAccountPermission("account.read"), jobs.getJob);
jobsRouter.patch("/:jobId", requireAuth, requireAccountPermission("jobs.create"), jobs.updateJob);
jobsRouter.delete("/:jobId", requireAuth, requireAccountPermission("jobs.create"), jobs.deleteJob);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];

const cannotCreate = errorResponse(
  "CannotCreateJobs",
  "The caller is a team member (only the owner, admins and lead hiring managers create jobs), or a lead hiring manager naming another lead: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);
const invalidJob = errorResponse(
  "InvalidJob",
  "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` lists the fields that are wrong, such as `locationIds.2` for an unknown location, `leadId` for someone who isn't a lead hiring manager here, `clientId` for a client of another agency, `remoteCountries` on an on-site job or `externalUrl` without `applyMode` `external`.",
);

const cannotEdit = errorResponse(
  "CannotEditJobs",
  "The caller is a team member (only the owner, admins and a job's lead edit it), or a lead hiring manager handing the job to another lead: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);
export const jobNotFound = errorResponse(
  "JobNotFound",
  "No such hiring account or job, or the caller can't see it (it's another lead's, or the caller isn't in the account): `NOT_FOUND`. The same answer either way.",
);
const whoSees =
  "The owner and admins see every job; a lead hiring manager sees the jobs they lead. Team members see the jobs they're put on (from milestone 18).";

export const jobPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs": {
    get: {
      tags,
      summary: "List jobs",
      description: `For any member. ${whoSees} Newest first.`,
      ...signedIn,
      requestParams: { path: accountParams, query: jobListQuery },
      responses: {
        200: jsonResponse("A page of jobs.", jobListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
    post: {
      tags,
      summary: "Create a draft",
      description:
        "For the owner, admins and lead hiring managers. Only the title is required, so a long form can be saved half done; publishing checks the rest. The draft is led by the caller unless the owner or an admin names a lead hiring manager. Lists from `/v1/meta` give the category and location ids.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: createJobBody } } },
      responses: {
        201: jsonResponse("The new draft.", jobBody),
        400: invalidJob,
        401: errorResponses.unauthenticated,
        403: cannotCreate,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}": {
    get: {
      tags,
      summary: "A job",
      description: `Every field. ${whoSees}`,
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job.", jobBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
    patch: {
      tags,
      summary: "Edit a job",
      description:
        "For the owner and admins, and the lead hiring manager who leads it. Only the fields sent change. The owner and admins can hand the job to a lead hiring manager or to themselves (`leadId`); after that, the old lead no longer sees it.",
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: updateJobBody } } },
      responses: {
        200: jsonResponse("The changed job.", jobBody),
        400: invalidJob,
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags,
      summary: "Delete a draft",
      description:
        "For the owner and admins, and the lead hiring manager who leads it. Only drafts can be deleted; published jobs are closed instead, so their applications and history stay.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        204: { description: "Deleted.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: jobNotFound,
        409: errorResponse("NotADraft", "The job isn't a draft: close it instead. `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
};
