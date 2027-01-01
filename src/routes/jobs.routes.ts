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
  "Only the owner, admins and a job's lead edit it: the caller is a team member, a lead hiring manager who's only on the job's team, or a lead hiring manager handing the job to another lead. `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);
/** For changes to a job's stages, questions and team. */
export const cannotChangeJob = errorResponse(
  "CannotChangeJob",
  "Only the owner, admins and a job's lead change it: the caller is a team member or a lead hiring manager who's only on the job's team. `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);
/** For changes to a job's stages: closed and expired jobs don't change. */
export const jobFinished = errorResponse("JobFinished", "The job is closed or expired, and those don't change: `CONFLICT`.");
export const jobNotFound = errorResponse(
  "JobNotFound",
  "No such hiring account or job, or the caller can't see it (they don't lead it and aren't on its team, or they aren't in the account): `NOT_FOUND`. The same answer either way.",
);
const whoSees =
  "The owner and admins see every job; others see the jobs they lead and the jobs whose team they're on.";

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
        "For the owner and admins, and the lead hiring manager who leads it. Only the fields sent change. The owner and admins can hand the job to a lead hiring manager or to themselves (`leadId`); after that, the old lead no longer sees it. Closed and expired jobs don't change. A job that isn't a draft must stay complete (as for publishing), and a live one keeps a deadline. The scam check reads the changed job: if it matches something new, or the job moves into domestic work, a live job goes back to `pending_review` until staff approve it again.",
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: updateJobBody } } },
      responses: {
        200: jsonResponse("The changed job.", jobBody),
        400: invalidJob,
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: jobNotFound,
        409: errorResponse(
          "CannotEditJob",
          "`CONFLICT`: the job is closed or expired. `JOB_INCOMPLETE`: the job isn't a draft, and after the change it would lack something a published job needs; `details` lists each field, as for publishing.",
        ),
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
