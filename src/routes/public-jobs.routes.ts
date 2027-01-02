import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as board from "../controllers/public-jobs.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { publicReads } from "../middleware/rate-limit.js";
import { employerPageBody, employerParams, jobSearchBody, jobSearchQuery, publicJobBody, publicJobParams } from "../schemas/public-jobs.schema.js";

/** The job board, under /v1/jobs: open to everyone, no sign-in. */
export const publicJobsRouter = Router();

publicJobsRouter.get("/", publicReads, board.searchJobs);
publicJobsRouter.get("/:jobId", publicReads, board.getPublicJob);

/** Employers' pages, under /v1/employers: open to everyone too. */
export const employersRouter = Router();

employersRouter.get("/:slug", publicReads, board.getEmployerPage);

const tags = ["Job board"];

export const publicJobPaths: ZodOpenApiPathsObject = {
  "/v1/jobs": {
    get: {
      tags,
      summary: "Search open jobs",
      description:
        "Public: no sign-in. Published jobs from employers that can post, a numbered page at a time with the total. Paused jobs and private ones (`applyMode: private`) aren't listed. Every filter given must match. Best match first with keywords, otherwise newest first. The answer has `Cache-Control: public, max-age=60`.",
      requestParams: { query: jobSearchQuery },
      responses: {
        200: jsonResponse("A page of jobs. Past the last page, `data` is empty.", jobSearchBody),
        400: errorResponses.validationFailed,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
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
  "/v1/employers/{slug}": {
    get: {
      tags,
      summary: "An employer's public page",
      description:
        "Public: no sign-in. A hiring account's public profile and its newest live jobs, from the `slug` on its jobs. Individuals show only their first name, their area and their jobs. The answer has `Cache-Control: public, max-age=60`.",
      requestParams: { path: employerParams },
      responses: {
        200: jsonResponse("The employer's page.", employerPageBody),
        400: errorResponses.validationFailed,
        404: errorResponse("NoEmployer", "No employer at this address, or it can't post jobs (suspended, blocked or closed): `NOT_FOUND`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
