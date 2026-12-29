import type { Request, RequestHandler, Response } from "express";
import { requireCaptcha } from "../lib/captcha.js";
import { HttpError } from "../lib/http.js";
import { ACCESS_TOKEN_SECONDS } from "../lib/tokens.js";
import { authOf } from "../middleware/auth.js";
import {
  FORGOT_PASSWORD_MESSAGE,
  forgotPasswordBody,
  RESEND_MESSAGE,
  resetPasswordBody,
  SIGN_UP_MESSAGE,
  signInBody,
  signInTwoStepBody,
  signUpBody,
  verifyEmailBody,
} from "../schemas/auth.schema.js";
import { meView } from "../schemas/me.schema.js";
import * as authService from "../services/auth.service.js";
import * as sessionsService from "../services/sessions.service.js";

/**
 * The refresh token's cookie. httpOnly, so page scripts can't read it; Secure; and
 * SameSite=Strict with a path that only the refresh endpoint matches, so browsers send
 * it nowhere else. The frontend calls the API with `credentials: "include"`.
 */
export const REFRESH_COOKIE = "refresh_token";
export const REFRESH_COOKIE_PATH = "/v1/auth/refresh";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: REFRESH_COOKIE_PATH } as const;

/**
 * The device cookie: a random value that lets sign-in recognise this browser, so a sign-in
 * from anywhere new emails the owner. Sent only to the sign-in endpoints; kept for a year.
 */
export const DEVICE_COOKIE = "device_id";
export const DEVICE_COOKIE_PATH = "/v1/auth/sign-in";
const DEVICE_COOKIE_DAYS = 365;

/** The refresh cookie, kept until the session ends. */
function setRefreshCookie(res: Response, tokens: authService.Tokens) {
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...cookieOptions,
    maxAge: Math.max(0, tokens.sessionExpiresAt.getTime() - Date.now()),
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, cookieOptions);
}

/** A cookie's value, if the request has it. */
function cookieOf(req: Request, cookie: string): string | undefined {
  for (const part of (req.get("cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookie) continue;
    try {
      return decodeURIComponent(value.join("="));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** What the session records about the device. Capped to the database's limit. */
function device(req: Request): authService.Device {
  const userAgent = req.get("user-agent");
  return {
    userAgent: userAgent ? Array.from(userAgent).slice(0, 512).join("") : null,
    ipAddress: req.ip ?? null,
  };
}

const accessToken = (token: string) => ({
  accessToken: token,
  tokenType: "Bearer" as const,
  expiresIn: ACCESS_TOKEN_SECONDS,
});

export const signUp: RequestHandler = async (req, res) => {
  const { captchaToken, ...input } = signUpBody.parse(req.body);
  // Before anything else, so a bot never reaches the password checks or the database.
  await requireCaptcha(captchaToken, req.ip);
  await authService.signUp(input);
  res.status(202).json({ message: SIGN_UP_MESSAGE });
};

export const signIn: RequestHandler = async (req, res) => {
  const result = await authService.signIn(signInBody.parse(req.body), device(req), cookieOf(req, DEVICE_COOKIE) ?? null);
  if ("challengeToken" in result) {
    res.status(202).json({ challengeToken: result.challengeToken, expiresAt: result.expiresAt.toISOString() });
    return;
  }
  sendSignedIn(res, result);
};

export const signInTwoStep: RequestHandler = async (req, res) => {
  const input = signInTwoStepBody.parse(req.body);
  sendSignedIn(res, await authService.signInTwoStep(input, device(req), cookieOf(req, DEVICE_COOKIE) ?? null));
};

/** Sets the sign-in cookies and sends the access token and the user. */
function sendSignedIn(res: Response, result: authService.SignedIn & { deviceCookie: string }) {
  setRefreshCookie(res, result);
  res.cookie(DEVICE_COOKIE, result.deviceCookie, {
    ...cookieOptions,
    path: DEVICE_COOKIE_PATH,
    maxAge: DEVICE_COOKIE_DAYS * 24 * 60 * 60 * 1000,
  });
  res.json({ ...accessToken(result.accessToken), user: meView(result.user) });
}

export const refresh: RequestHandler = async (req, res) => {
  const token = cookieOf(req, REFRESH_COOKIE);
  try {
    if (!token) throw new HttpError(401, "Your session has ended. Please sign in again");
    const result = await authService.refresh(token);
    setRefreshCookie(res, result);
    res.json(accessToken(result.accessToken));
  } catch (err) {
    // A refused token is no use to keep.
    if (err instanceof HttpError && (err.status === 401 || err.status === 403)) clearRefreshCookie(res);
    throw err;
  }
};

export const verifyEmail: RequestHandler = async (req, res) => {
  await authService.verifyEmail(verifyEmailBody.parse(req.body).token);
  res.status(204).end();
};

export const resendVerificationEmail: RequestHandler = async (req, res) => {
  await authService.resendVerificationEmail(authOf(req).user);
  res.status(202).json({ message: RESEND_MESSAGE });
};

export const signOut: RequestHandler = async (req, res) => {
  await authService.signOut(authOf(req).sessionId);
  clearRefreshCookie(res);
  res.status(204).end();
};

export const forgotPassword: RequestHandler = async (req, res) => {
  const { captchaToken, email } = forgotPasswordBody.parse(req.body);
  await requireCaptcha(captchaToken, req.ip);
  await authService.forgotPassword(email);
  res.status(202).json({ message: FORGOT_PASSWORD_MESSAGE });
};

export const resetPassword: RequestHandler = async (req, res) => {
  await authService.resetPassword(resetPasswordBody.parse(req.body));
  res.status(204).end();
};

export const signOutEverywhere: RequestHandler = async (req, res) => {
  await sessionsService.endAllSessions(authOf(req).userId);
  clearRefreshCookie(res);
  res.status(204).end();
};
