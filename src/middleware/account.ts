import type { Request, RequestHandler } from "express";
import type { AccountRole, HiringAccount } from "../generated/prisma/client.js";
import { HttpError } from "../lib/http.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { findMembership } from "../services/accounts.service.js";
import { authOf } from "./auth.js";

/** The hiring account in the path and the caller's role in it, set by requireAccountRole. */
export interface AccountAccess {
  account: HiringAccount;
  role: AccountRole;
}

declare global {
  namespace Express {
    interface Request {
      hiringAccount?: AccountAccess;
    }
  }
}

/** Roles by rank: each can do what those below it can. */
const RANK: Record<AccountRole, number> = { owner: 4, admin: 3, lead_hiring_manager: 2, team_member: 1 };
const NEEDS: Record<AccountRole, string> = {
  owner: "the owner",
  admin: "an owner or admin",
  lead_hiring_manager: "a lead hiring manager, admin or owner",
  team_member: "a member",
};

/**
 * For routes under /v1/accounts/:accountId, after requireAuth: the caller must be in the
 * account with at least this role. An account they aren't in is a 404, as if it didn't
 * exist, so ids can't be used to probe. Sets req.hiringAccount.
 */
export function requireAccountRole(min: AccountRole = "team_member"): RequestHandler {
  return async (req, _res, next) => {
    const { accountId } = accountParams.parse(req.params);
    const membership = await findMembership(accountId, authOf(req).userId);
    if (!membership) throw new HttpError(404, "Hiring account not found");
    if (RANK[membership.role] < RANK[min]) throw new HttpError(403, `Only ${NEEDS[min]} of the hiring account can do this`);
    req.hiringAccount = { account: membership.account, role: membership.role };
    next();
  };
}

/** req.hiringAccount in a handler behind requireAccountRole. */
export function accountOf(req: Request): AccountAccess {
  if (!req.hiringAccount) throw new Error("requireAccountRole must run before this handler");
  return req.hiringAccount;
}
