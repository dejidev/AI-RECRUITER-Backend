import type { Request, RequestHandler } from "express";
import type { AccountRole, HiringAccount } from "../generated/prisma/client.js";
import { can, whoCan, type AccountPermission } from "../lib/account-permissions.js";
import { HttpError } from "../lib/http.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { findMembership } from "../services/accounts.service.js";
import { authOf } from "./auth.js";

/** The hiring account in the path and the caller's membership of it, set by requireAccountPermission. */
export interface AccountAccess {
  account: HiringAccount;
  role: AccountRole;
  membershipId: string;
}

declare global {
  namespace Express {
    interface Request {
      hiringAccount?: AccountAccess;
    }
  }
}

/**
 * For routes under /v1/accounts/:accountId, after requireAuth: the caller must be in the
 * account, with a role that has the permission (lib/account-permissions.ts). An account
 * they aren't in is a 404, as if it didn't exist, so ids can't be used to probe. The
 * membership is read at every request, so a removed member loses access at once. Sets
 * req.hiringAccount.
 */
export function requireAccountPermission(permission: AccountPermission): RequestHandler {
  return async (req, _res, next) => {
    const { accountId } = accountParams.parse(req.params);
    const membership = await findMembership(accountId, authOf(req).userId);
    if (!membership) throw new HttpError(404, "Hiring account not found");
    if (!can(membership.role, permission)) {
      throw new HttpError(403, `Only ${whoCan(permission)} of the hiring account can do this`);
    }
    req.hiringAccount = { account: membership.account, role: membership.role, membershipId: membership.id };
    next();
  };
}

/** req.hiringAccount in a handler behind requireAccountPermission. */
export function accountOf(req: Request): AccountAccess {
  if (!req.hiringAccount) throw new Error("requireAccountPermission must run before this handler");
  return req.hiringAccount;
}
