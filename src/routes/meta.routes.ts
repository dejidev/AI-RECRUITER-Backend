import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as meta from "../controllers/meta.controller.js";
import { errorResponses, jsonResponse } from "../lib/openapi.js";
import { limit } from "../middleware/rate-limit.js";
import { categoryListBody, locationListBody, skillListBody } from "../schemas/meta.schema.js";

/** The lists job forms and search filters use, under /v1/meta. Public. */
export const metaRouter = Router();

// Generous, since many people on Nigerian mobile networks share one IP address, and the
// answers are cached for an hour.
metaRouter.use(limit(300, 1));
metaRouter.get("/categories", meta.listCategories);
metaRouter.get("/locations", meta.listLocations);
metaRouter.get("/skills", meta.listSkills);

const tags = ["Lists"];
const cached =
  " Public. Rarely changes: the answer has `Cache-Control: public, max-age=3600` and an `ETag`, so keep it and ask again with `If-None-Match` after an hour.";
const errors = { 429: errorResponses.rateLimited, 500: errorResponses.internalError };

export const metaPaths: ZodOpenApiPathsObject = {
  "/v1/meta/categories": {
    get: {
      tags,
      summary: "Job categories",
      description: `For job forms and search filters, covering domestic and blue-collar work as well as office roles.${cached}`,
      responses: { 200: jsonResponse("Every category.", categoryListBody), ...errors },
    },
  },
  "/v1/meta/locations": {
    get: {
      tags,
      summary: "States and cities",
      description: `Nigeria's 36 states and the FCT, each with its capital, main towns and (for Lagos and Abuja) areas. Jobs name a state, or a city within one.${cached}`,
      responses: { 200: jsonResponse("Every state with its cities.", locationListBody), ...errors },
    },
  },
  "/v1/meta/skills": {
    get: {
      tags,
      summary: "Skill names to suggest",
      description: `Suggestions while typing skills, so people spell them the same way. Skills on jobs are free tags: any name is allowed, not only these. The whole list is small, so filter it in the browser.${cached}`,
      responses: { 200: jsonResponse("Every suggestion.", skillListBody), ...errors },
    },
  },
};
