import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { createJobBody } from "../schemas/jobs.schema.js";
import * as jobs from "../services/jobs.service.js";

export const createJob: RequestHandler = async (req, res) => {
  res.status(201).json(await jobs.createJob(accountOf(req), createJobBody.parse(req.body)));
};
