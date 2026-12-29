import type { RequestHandler } from "express";
import { PERMISSIONS } from "../lib/permissions.js";
import { authOf } from "../middleware/auth.js";
import { staffOf } from "../middleware/staff.js";

export const getStaffMe: RequestHandler = (req, res) => {
  res.json({ userId: authOf(req).userId, ...staffOf(req) });
};

export const listPermissions: RequestHandler = (_req, res) => {
  res.json({ permissions: Object.entries(PERMISSIONS).map(([name, description]) => ({ name, description })) });
};
