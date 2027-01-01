import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as questions from "../controllers/questions.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { questionListBody, setQuestionsBody } from "../schemas/questions.schema.js";
import { cannotChangeJob, jobNotFound } from "./jobs.routes.js";

/** A job's screening questions, under /v1/accounts/:accountId/jobs/:jobId/questions. */
export const questionsRouter = Router({ mergeParams: true });

questionsRouter.get("/", requireAuth, requireAccountPermission("account.read"), questions.listQuestions);
questionsRouter.put("/", requireAuth, requireAccountPermission("jobs.create"), questions.setQuestions);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Jobs"];

export const questionPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/jobs/{jobId}/questions": {
    get: {
      tags,
      summary: "A job's screening questions",
      description: "For anyone who can see the job. In the order applicants see them.",
      ...signedIn,
      requestParams: { path: jobParams },
      responses: {
        200: jsonResponse("The job's questions.", questionListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: jobNotFound,
        500: errorResponses.internalError,
      },
    },
    put: {
      tags,
      summary: "Set a job's screening questions",
      description:
        "For the owner and admins, and the lead hiring manager who leads the job. Replaces the list: questions sent with an `id` keep it (their type can't change), new ones get one, and the job's other questions are deleted. Answers the questions afterwards.",
      ...signedIn,
      requestParams: { path: jobParams },
      requestBody: { required: true, content: { "application/json": { schema: setQuestionsBody } } },
      responses: {
        200: jsonResponse("The job's questions, in order.", questionListBody),
        400: errorResponse(
          "InvalidQuestions",
          "The request is invalid: `VALIDATION_FAILED`, `INVALID_JSON` or `BAD_REQUEST`. `details` names the field, such as `questions.2.acceptedAnswers.0` for an answer that isn't one of the options, `questions.1.id` for an id that isn't one of this job's questions, or `questions.1.type` for a kept question whose type changed.",
        ),
        401: errorResponses.unauthenticated,
        403: cannotChangeJob,
        404: jobNotFound,
        409: errorResponse(
          "CannotChangeQuestions",
          "`CONFLICT`: the job is closed or expired. `JOB_INCOMPLETE`: the job isn't a draft and its deadline has passed; choose a new one first.",
        ),
        500: errorResponses.internalError,
      },
    },
  },
};
