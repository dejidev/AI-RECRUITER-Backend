import type { RequestHandler } from "express";
import { pageQuery } from "../lib/pagination.js";
import { accountOf } from "../middleware/account.js";
import { authOf } from "../middleware/auth.js";
import {
  invitationListQuery,
  invitationParams,
  invitationTokenParams,
  memberParams,
  sendInvitationBody,
  transferOwnershipBody,
  updateMemberBody,
} from "../schemas/team.schema.js";
import * as invitations from "../services/invitations.service.js";
import * as members from "../services/members.service.js";

export const listMembers: RequestHandler = async (req, res) => {
  res.json(await members.listMembers(accountOf(req).account.id, pageQuery.parse(req.query)));
};

export const updateMember: RequestHandler = async (req, res) => {
  const { memberId } = memberParams.parse(req.params);
  res.json(await members.updateMember(accountOf(req), memberId, updateMemberBody.parse(req.body)));
};

export const removeMember: RequestHandler = async (req, res) => {
  await members.removeMember(accountOf(req), memberParams.parse(req.params).memberId);
  res.status(204).end();
};

export const leaveAccount: RequestHandler = async (req, res) => {
  await members.leaveAccount(accountOf(req));
  res.status(204).end();
};

export const transferOwnership: RequestHandler = async (req, res) => {
  res.json(await members.transferOwnership(accountOf(req), authOf(req).user, transferOwnershipBody.parse(req.body)));
};

export const sendInvitation: RequestHandler = async (req, res) => {
  const input = sendInvitationBody.parse(req.body);
  res.status(201).json(await invitations.sendInvitation(accountOf(req), authOf(req).user, input));
};

export const listInvitations: RequestHandler = async (req, res) => {
  res.json(await invitations.listInvitations(accountOf(req), invitationListQuery.parse(req.query)));
};

export const cancelInvitation: RequestHandler = async (req, res) => {
  await invitations.cancelInvitation(accountOf(req), invitationParams.parse(req.params).invitationId);
  res.status(204).end();
};

export const resendInvitation: RequestHandler = async (req, res) => {
  res.json(await invitations.resendInvitation(accountOf(req), invitationParams.parse(req.params).invitationId));
};

export const peekInvitation: RequestHandler = async (req, res) => {
  res.json(await invitations.peekInvitation(invitationTokenParams.parse(req.params).token));
};

export const acceptInvitation: RequestHandler = async (req, res) => {
  res.json(await invitations.acceptInvitation(authOf(req).user, invitationTokenParams.parse(req.params).token));
};

export const declineInvitation: RequestHandler = async (req, res) => {
  await invitations.declineInvitation(authOf(req).user, invitationTokenParams.parse(req.params).token);
  res.status(204).end();
};
