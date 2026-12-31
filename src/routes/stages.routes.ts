import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as stages from "../controllers/stages.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { addStageBody, jobStageListBody, reorderStagesBody, stageParams, updateStageBody } from "../schemas/stages.schema.js";
import { jobNotFound } from "./jobs.routes.js";

/** A job's stages, under /v1/accounts/:accountId/jobs/:jobId/stages. */
export const stagesRouter = Router({ mergeParams: true });

const editors = [requireAuth, requireAccountPermission("jobs.create")];

stagesRouter.get("/", requireAuth, requireAccountPermission("account.read"), stages.listStages);
stagesRouter.post("/", ...editors, stages.addStage);
stagesRouter.put("/order", ...editors, stages.reorderStages);
stagesRouter.patch("/:stageId", ...editors, stages.updateStage);
stagesRouter.delete("/:stageId", ...editors, stages.deleteStage);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];
const whoEdits = "For the owner and admins, and the lead hiring manager who leads the job.";
const answersList = "Answers the job's stages afterwards, in order.";

const cannotEdit = errorResponse(
  "CannotEditStages",
  "The caller is a team member (only the owner, admins and a job's lead change its stages): `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);
const stageNotFound = errorResponse(
  "StageNotFound",
  "No such hiring account, job or stage, the stage belongs to another job, or the caller can't see the job: `NOT_FOUND`.",
);
const invalidStage = errorResponse(
  "InvalidStage",
  "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` names the field, such as `name` for a name another stage uses (in any case) or `scheduling` on a stage that isn't an interview.",
);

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
    post: {
      tags,
      summary: "Add a stage",
      description: `${whoEdits} A job has at most 20 stages. ${answersList}`,
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: addStageBody } } },
      responses: {
        201: jsonResponse("Added.", jobStageListBody),
        400: errorResponse(
          "InvalidNewStage",
          "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` names the field, such as `name` for a name another stage uses (in any case), `position` outside the stages that can move, or `scheduling` on a stage that isn't an interview.",
        ),
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: jobNotFound,
        409: errorResponse("TooManyStages", "The job already has 20 stages: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/stages/order": {
    put: {
      tags,
      summary: "Reorder the stages",
      description: `${whoEdits} Send every stage; the four fixed ones stay where they are. ${answersList}`,
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: reorderStagesBody } } },
      responses: {
        200: jsonResponse("The stages in their new order.", jobStageListBody),
        400: errorResponse(
          "InvalidOrder",
          "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `stageIds` when it doesn't list every stage of the job once, or moves `applied`, `hired`, `rejected` or `withdrawn`.",
        ),
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/jobs/{jobId}/stages/{stageId}": {
    patch: {
      tags,
      summary: "Rename a stage or change its scheduling",
      description: `${whoEdits} ${answersList}`,
      ...signedIn,
      requestParams: { path: stageParams },
      requestBody: { required: true, content: { "application/json": { schema: updateStageBody } } },
      responses: {
        200: jsonResponse("The job's stages, the change included.", jobStageListBody),
        400: invalidStage,
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: stageNotFound,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags,
      summary: "Delete a stage",
      description: `${whoEdits} Any stage but \`applied\`, \`hired\`, \`rejected\` and \`withdrawn\`; the stages after it move up.`,
      ...signedIn,
      requestParams: { path: stageParams },
      responses: {
        204: { description: "Deleted.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotEdit,
        404: stageNotFound,
        409: errorResponse("FixedStage", "The stage is one of the four every job has: rename it instead. `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
};
