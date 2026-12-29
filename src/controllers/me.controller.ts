import type { RequestHandler } from "express";
import { authOf } from "../middleware/auth.js";
import {
  CHANGE_EMAIL_MESSAGE,
  changeEmailBody,
  changePasswordBody,
  confirmEmailChangeBody,
  undoEmailChangeBody,
} from "../schemas/auth.schema.js";
import { pageQuery } from "../lib/pagination.js";
import {
  meView,
  sessionParams,
  sessionView,
  updateMeBody,
  updateNotificationSettingsBody,
} from "../schemas/me.schema.js";
import * as meService from "../services/me.service.js";
import * as notificationSettings from "../services/notification-settings.service.js";
import * as sessionsService from "../services/sessions.service.js";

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

export const listSessions: RequestHandler = async (req, res) => {
  const auth = authOf(req);
  const page = await sessionsService.listSessions(auth.userId, pageQuery.parse(req.query));
  res.json({ data: page.data.map((s) => sessionView(s, auth.sessionId)), nextCursor: page.nextCursor });
};

export const endSession: RequestHandler = async (req, res) => {
  const { sessionId } = sessionParams.parse(req.params);
  await sessionsService.endSession(authOf(req).userId, sessionId);
  res.status(204).end();
};

export const changeEmail: RequestHandler = async (req, res) => {
  await meService.changeEmail(authOf(req).user, changeEmailBody.parse(req.body));
  res.status(202).json({ message: CHANGE_EMAIL_MESSAGE });
};

export const confirmEmailChange: RequestHandler = async (req, res) => {
  await meService.confirmEmailChange(confirmEmailChangeBody.parse(req.body).token);
  res.status(204).end();
};

export const undoEmailChange: RequestHandler = async (req, res) => {
  await meService.undoEmailChange(undoEmailChangeBody.parse(req.body).token);
  res.status(204).end();
};

export const getNotificationSettings: RequestHandler = async (req, res) => {
  res.json(await notificationSettings.getNotificationSettings(authOf(req).userId));
};

export const updateNotificationSettings: RequestHandler = async (req, res) => {
  const { email } = updateNotificationSettingsBody.parse(req.body);
  res.json(await notificationSettings.updateNotificationSettings(authOf(req).userId, email));
};
