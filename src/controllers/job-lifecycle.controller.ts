import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { closeJobBody, jobParams } from "../schemas/jobs.schema.js";
import * as lifecycle from "../services/job-lifecycle.service.js";

export const publishJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.publishJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const withdrawJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.withdrawJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const pauseJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.pauseJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const resumeJob: RequestHandler = async (req, res) => {
  res.json(await lifecycle.resumeJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const duplicateJob: RequestHandler = async (req, res) => {
  res.status(201).json(await lifecycle.duplicateJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const closeJob: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.json(await lifecycle.closeJob(accountOf(req), jobId, closeJobBody.parse(req.body).reason));
};
