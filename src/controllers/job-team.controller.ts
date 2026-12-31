import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { setJobTeamBody } from "../schemas/job-team.schema.js";
import { jobParams } from "../schemas/jobs.schema.js";
import * as team from "../services/job-team.service.js";

export const listJobTeam: RequestHandler = async (req, res) => {
  res.json(await team.listJobTeam(accountOf(req), jobParams.parse(req.params).jobId));
};

export const setJobTeam: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.json(await team.setJobTeam(accountOf(req), jobId, setJobTeamBody.parse(req.body).memberIds));
};
