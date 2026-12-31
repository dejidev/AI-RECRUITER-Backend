import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { jobParams } from "../schemas/jobs.schema.js";
import * as stages from "../services/stages.service.js";

export const listStages: RequestHandler = async (req, res) => {
  res.json(await stages.listStages(accountOf(req), jobParams.parse(req.params).jobId));
};
