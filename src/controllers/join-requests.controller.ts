import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { authOf } from "../middleware/auth.js";
import { accountParams } from "../schemas/accounts.schema.js";
import {
  approveJoinRequestBody,
  askToJoinBody,
  joinRequestListQuery,
  joinRequestParams,
  myJoinRequestParams,
} from "../schemas/join-requests.schema.js";
import * as joinRequests from "../services/join-requests.service.js";

export const askToJoin: RequestHandler = async (req, res) => {
  const { accountId } = accountParams.parse(req.params);
  const { message } = askToJoinBody.parse(req.body ?? {});
  res.status(201).json(await joinRequests.askToJoin(authOf(req).user, accountId, message ?? null));
};

export const listJoinRequests: RequestHandler = async (req, res) => {
  res.json(await joinRequests.listJoinRequests(accountOf(req), joinRequestListQuery.parse(req.query)));
};

export const approveJoinRequest: RequestHandler = async (req, res) => {
  const { requestId } = joinRequestParams.parse(req.params);
  const input = approveJoinRequestBody.parse(req.body ?? {});
  res.json(await joinRequests.approveJoinRequest(accountOf(req), authOf(req).user, requestId, input));
};

export const rejectJoinRequest: RequestHandler = async (req, res) => {
  const { requestId } = joinRequestParams.parse(req.params);
  res.json(await joinRequests.rejectJoinRequest(accountOf(req), authOf(req).user, requestId));
};

export const listMyJoinRequests: RequestHandler = async (req, res) => {
  res.json(await joinRequests.listMyJoinRequests(authOf(req).userId, joinRequestListQuery.parse(req.query)));
};

export const withdrawJoinRequest: RequestHandler = async (req, res) => {
  await joinRequests.withdrawJoinRequest(authOf(req).userId, myJoinRequestParams.parse(req.params).requestId);
  res.status(204).end();
};
