import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as board from "../controllers/public-jobs.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { publicReads } from "../middleware/rate-limit.js";
import { publicJobBody, publicJobParams } from "../schemas/public-jobs.schema.js";

/** The job board, under /v1/jobs: open to everyone, no sign-in. */
export const publicJobsRouter = Router();

publicJobsRouter.get("/:jobId", publicReads, board.getPublicJob);

const tags = ["Job board"];

export const publicJobPaths: ZodOpenApiPathsObject = {
  "/v1/jobs/{jobId}": {
    get: {
      tags,
      summary: "A job's public page",
      description:
        "Public: no sign-in. An open job as applicants see it: `published`, or `paused` (shown without the apply button: `acceptingApplications` is `false`). Pay shows only when the employer shows it, and screening questions without their accepted answers. The answer has `Cache-Control: public, max-age=60`.",
      requestParams: { path: publicJobParams },
      responses: {
        200: jsonResponse("The job.", publicJobBody),
        400: errorResponses.validationFailed,
        404: errorResponse("NoOpenJob", "No such job, or it isn't open to the public (a draft, or waiting for review), or its employer can't post: `NOT_FOUND`."),
        410: errorResponse("JobEnded", "The job has closed or expired: `GONE`. Say so, and offer similar jobs."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
