import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { jobParams } from "../schemas/jobs.schema.js";
import * as lifecycle from "../services/job-lifecycle.service.js";

export const publishJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.publishJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const withdrawJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.withdrawJob(accountOf(req), jobParams.parse(req.params).jobId));
};
