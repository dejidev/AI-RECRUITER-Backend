import type { Request, RequestHandler, Response } from "express";
import type { User } from "../generated/prisma/client.js";
import { HttpError } from "../lib/http.js";
import { verifyAccessToken } from "../lib/tokens.js";
import { userForSession } from "../services/auth.service.js";

/** Who is calling, set by requireAuth. */
export interface Auth {
  userId: string;
  sessionId: string;
  staff: boolean;
  user: User;
}

// Adds req.auth to Express's Request type.
declare global {
  namespace Express {
    interface Request {
      auth?: Auth;
    }
  }
}

const BEARER = /^Bearer ([\w.-]+)$/i;

/** The 401 answer. Per RFC 6750 it says which kind of token to send, and whether the one sent failed. */
function refuse(res: Response, tokenSent: boolean): never {
  res.set("WWW-Authenticate", tokenSent ? 'Bearer error="invalid_token"' : "Bearer");
  throw new HttpError(401, "Not signed in, or the session has ended");
}

/**
 * For routes that need a signed-in user. Checks the access token, then that its session
 * still exists and the account is active, so signing out or suspending an account works
 * at once rather than when the token expires. Sets req.auth.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const header = req.get("authorization");
  const token = header ? BEARER.exec(header)?.[1] : undefined;
  const claims = token ? verifyAccessToken(token) : null;
  if (!claims) refuse(res, header !== undefined);
  const user = await userForSession(claims);
  if (!user) refuse(res, true);
  req.auth = { ...claims, user };
  next();
};

/** req.auth in a handler behind requireAuth. */
export function authOf(req: Request): Auth {
  if (!req.auth) throw new Error("requireAuth must run before this handler");
  return req.auth;
}
