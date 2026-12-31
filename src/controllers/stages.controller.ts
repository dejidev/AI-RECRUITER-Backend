import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { jobParams } from "../schemas/jobs.schema.js";
import { addStageBody, reorderStagesBody, stageParams, updateStageBody } from "../schemas/stages.schema.js";
import * as stages from "../services/stages.service.js";

export const listStages: RequestHandler = async (req, res) => {
  res.json(await stages.listStages(accountOf(req), jobParams.parse(req.params).jobId));
};

export const addStage: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.status(201).json(await stages.addStage(accountOf(req), jobId, addStageBody.parse(req.body)));
};

export const updateStage: RequestHandler = async (req, res) => {
  const { jobId, stageId } = stageParams.parse(req.params);
  res.json(await stages.updateStage(accountOf(req), jobId, stageId, updateStageBody.parse(req.body)));
};

export const reorderStages: RequestHandler = async (req, res) => {
  const { jobId } = jobParams.parse(req.params);
  res.json(await stages.reorderStages(accountOf(req), jobId, reorderStagesBody.parse(req.body).stageIds));
};

export const deleteStage: RequestHandler = async (req, res) => {
  const { jobId, stageId } = stageParams.parse(req.params);
  await stages.deleteStage(accountOf(req), jobId, stageId);
  res.status(204).end();
};
