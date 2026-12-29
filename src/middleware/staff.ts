import type { Request, RequestHandler } from "express";
import { HttpError } from "../lib/http.js";
import { allows, type StaffAccess, type StaffNeed, staffAccess, SUPER_ADMIN } from "../services/staff.service.js";
import { authOf } from "./auth.js";

// Adds req.staff to Express's Request type.
declare global {
  namespace Express {
    interface Request {
      staff?: StaffAccess;
    }
  }
}

/**
 * For /v1/admin routes, after requireAuth: the caller must be staff with two-step
 * verification on, and have the permission named (any staff member if none is), or be a
 * super admin for SUPER_ADMIN. Sets req.staff.
 */
export function requireStaff(need?: StaffNeed): RequestHandler {
  return async (req, _res, next) => {
    const { user } = authOf(req);
    const access = await staffAccess(user);
    if (!access) throw new HttpError(403, "Only staff can do this");
    // Staff sign in once without it, only to turn it on.
    if (!user.twoStepEnabledAt) {
      throw new HttpError(403, "Turn on two-step verification before using staff tools", { code: "TWO_STEP_REQUIRED" });
    }
    if (need && !allows(access, need)) {
      throw new HttpError(403, need === SUPER_ADMIN ? "Only a super admin can do this" : `This needs the ${need} permission`);
    }
    req.staff = access;
    next();
  };
}

/** req.staff in a handler behind requireStaff. */
export function staffOf(req: Request): StaffAccess {
  if (!req.staff) throw new Error("requireStaff must run before this handler");
  return req.staff;
}
