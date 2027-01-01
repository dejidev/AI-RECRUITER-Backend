import type { Request, RequestHandler } from "express";
import { PERMISSIONS } from "../lib/permissions.js";
import { authOf } from "../middleware/auth.js";
import { staffOf } from "../middleware/staff.js";
import { auditLogQuery, reasonBody, userParams } from "../schemas/admin.schema.js";
import * as adminUsers from "../services/admin-users.service.js";
import type { AuditAction } from "../lib/audit-actions.js";
import { listAuditLog } from "../services/audit.service.js";

/** The staff member making the request, for the audit log. */
export function actorOf(req: Request): adminUsers.Actor {
  return { userId: authOf(req).userId, access: staffOf(req), ipAddress: req.ip ?? null };
}

export const getStaffMe: RequestHandler = (req, res) => {
  res.json({ userId: authOf(req).userId, ...staffOf(req) });
};

export const listPermissions: RequestHandler = (_req, res) => {
  res.json({ permissions: Object.entries(PERMISSIONS).map(([name, description]) => ({ name, description })) });
};

export const resetTwoStep: RequestHandler = async (req, res) => {
  const { userId } = userParams.parse(req.params);
  const { reason } = reasonBody.parse(req.body);
  await adminUsers.resetTwoStep(actorOf(req), userId, reason);
  res.status(204).end();
};

export const getAuditLog: RequestHandler = async (req, res) => {
  const query = auditLogQuery.parse(req.query);
  res.json(await listAuditLog({ ...query, action: query.action as AuditAction | undefined }));
};
