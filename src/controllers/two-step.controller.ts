import type { RequestHandler } from "express";
import { authOf } from "../middleware/auth.js";
import { disableTwoStepBody, enableTwoStepBody, newRecoveryCodesBody } from "../schemas/two-step.schema.js";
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

export const newRecoveryCodes: RequestHandler = async (req, res) => {
  res.json(await twoStep.newRecoveryCodesFor(authOf(req).user, newRecoveryCodesBody.parse(req.body).code));
};

export const disableTwoStep: RequestHandler = async (req, res) => {
  await twoStep.disableTwoStep(authOf(req).user, disableTwoStepBody.parse(req.body));
  res.status(204).end();
};
