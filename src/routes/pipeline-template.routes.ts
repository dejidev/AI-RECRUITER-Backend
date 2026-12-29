import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as templates from "../controllers/pipeline-template.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { pipelineTemplateBody, pipelineTemplateResultBody } from "../schemas/pipeline-template.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/** The stages new jobs start with, at /v1/accounts/:accountId/pipeline-template. */
export const pipelineTemplateRouter = Router({ mergeParams: true });

const managers = [requireAuth, requireAccountPermission("pipeline.manage")];
pipelineTemplateRouter.get("/", requireAuth, requireAccountPermission("account.read"), templates.getPipelineTemplate);
pipelineTemplateRouter.put("/", ...managers, templates.setPipelineTemplate);
pipelineTemplateRouter.delete("/", ...managers, templates.resetPipelineTemplate);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Hiring accounts"];

const notAdmin = errorResponse(
  "CannotChangePipelineTemplate",
  "The caller isn't the owner or an admin: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);

export const pipelineTemplatePaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/pipeline-template": {
    get: {
      tags,
      summary: "The pipeline template",
      description: "For any member: the stages new jobs start with. AI Recruiter's defaults until the owner or an admin changes them.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        200: jsonResponse("The stages, in order.", pipelineTemplateResultBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
    put: {
      tags,
      summary: "Set the pipeline template",
      description:
        "For the owner and admins. Jobs created afterwards start with these stages; existing jobs keep theirs. Sending exactly the defaults is the same as resetting.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: pipelineTemplateBody } } },
      responses: {
        200: jsonResponse("The new template.", pipelineTemplateResultBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags,
      summary: "Go back to the default stages",
      description: "For the owner and admins. Answers with the defaults.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        200: jsonResponse("The default template.", pipelineTemplateResultBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
};
