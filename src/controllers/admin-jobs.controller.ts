import type { RequestHandler } from "express";
import { adminJobParams, reviewQueueQuery } from "../schemas/admin-jobs.schema.js";
import { reasonBody } from "../schemas/admin.schema.js";
import * as review from "../services/job-review.service.js";
import { actorOf } from "./admin.controller.js";

export const listReviewQueue: RequestHandler = async (req, res) => {
  res.json(await review.listReviewQueue(reviewQueueQuery.parse(req.query).limit));
};

export const getAdminJob: RequestHandler = async (req, res) => {
  res.json(await review.getAdminJob(adminJobParams.parse(req.params).jobId));
};

export const approveJob: RequestHandler = async (req, res) => {
  res.json(await review.approveJob(actorOf(req), adminJobParams.parse(req.params).jobId));
};

export const rejectJob: RequestHandler = async (req, res) => {
  const { jobId } = adminJobParams.parse(req.params);
  res.json(await review.rejectJob(actorOf(req), jobId, reasonBody.parse(req.body).reason));
};
