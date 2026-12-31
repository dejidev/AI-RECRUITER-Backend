import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { setQuestionsBody } from "../schemas/questions.schema.js";
import * as questions from "../services/questions.service.js";

export const listQuestions: RequestHandler = async (req, res) => {
  res.json(await questions.listQuestions(accountOf(req), jobParams.parse(req.params).jobId));
};

export const setQuestions: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.json(await questions.setQuestions(accountOf(req), jobId, setQuestionsBody.parse(req.body).questions));
};
