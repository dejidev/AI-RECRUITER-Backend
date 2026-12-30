import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { createJobBody, jobListQuery, jobParams, updateJobBody } from "../schemas/jobs.schema.js";
import * as jobs from "../services/jobs.service.js";

export const createJob: RequestHandler = async (req, res) => {
  res.status(201).json(await jobs.createJob(accountOf(req), createJobBody.parse(req.body)));
};

export const listJobs: RequestHandler = async (req, res) => {
  res.json(await jobs.listJobs(accountOf(req), jobListQuery.parse(req.query)));
};

export const getJob: RequestHandler = async (req, res) => {
  res.json(await jobs.getJob(accountOf(req), jobParams.parse(req.params).jobId));
};

export const deleteJob: RequestHandler = async (req, res) => {
  await jobs.deleteJob(accountOf(req), jobParams.parse(req.params).jobId);
  res.status(204).end();
};

export const updateJob: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.json(await jobs.updateJob(accountOf(req), jobId, updateJobBody.parse(req.body)));
};
