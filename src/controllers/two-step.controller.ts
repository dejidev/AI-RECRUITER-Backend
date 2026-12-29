import type { RequestHandler } from "express";
import { authOf } from "../middleware/auth.js";
import { enableTwoStepBody } from "../schemas/two-step.schema.js";
import * as twoStep from "../services/two-step.service.js";

export const getTwoStep: RequestHandler = async (req, res) => {
  res.json(await twoStep.twoStepStatus(authOf(req).user));
};

export const setUpTwoStep: RequestHandler = async (req, res) => {
  res.json(await twoStep.setUpTwoStep(authOf(req).user));
};

export const enableTwoStep: RequestHandler = async (req, res) => {
  res.json(await twoStep.enableTwoStep(authOf(req).user, enableTwoStepBody.parse(req.body)));
};
