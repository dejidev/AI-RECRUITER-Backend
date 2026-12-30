import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as jobs from "../controllers/jobs.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { createJobBody, jobBody } from "../schemas/jobs.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/** A hiring account's jobs, under /v1/accounts/:accountId/jobs. */
export const jobsRouter = Router({ mergeParams: true });

jobsRouter.post("/", requireAuth, requireAccountPermission("jobs.create"), jobs.createJob);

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

export const jobPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs": {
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
};
