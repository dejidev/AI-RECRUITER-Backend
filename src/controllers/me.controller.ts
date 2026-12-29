import type { RequestHandler } from "express";
import { authOf } from "../middleware/auth.js";
import { changePasswordBody } from "../schemas/auth.schema.js";
import { meView, updateMeBody } from "../schemas/me.schema.js";
import * as meService from "../services/me.service.js";

export const getMe: RequestHandler = (req, res) => {
  res.json(meView(authOf(req).user));
};

export const updateMe: RequestHandler = async (req, res) => {
  const changes = updateMeBody.parse(req.body);
  res.json(meView(await meService.updateMe(authOf(req).userId, changes)));
};

export const changePassword: RequestHandler = async (req, res) => {
  await meService.changePassword(authOf(req), changePasswordBody.parse(req.body));
  res.status(204).end();
};
