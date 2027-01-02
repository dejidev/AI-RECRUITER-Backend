import type { RequestHandler } from "express";
import { publicJobParams } from "../schemas/public-jobs.schema.js";
import * as board from "../services/public-jobs.service.js";

/** Public pages may be kept for a minute, by browsers and by caches between. */
const PUBLIC_CACHE = "public, max-age=60";

export const getPublicJob: RequestHandler = async (req, res) => {
  const job = await board.getPublicJob(publicJobParams.parse(req.params).jobId);
  res.set("Cache-Control", PUBLIC_CACHE).json(job);
};
