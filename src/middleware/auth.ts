import type { RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../env.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";

export function createToken(userId: number): string {
  return jwt.sign({}, env.JWT_SECRET, { subject: String(userId), expiresIn: "7d" });
}

/** The frontend sends the bare token; "Bearer <token>" is accepted too. */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Not Authenticated");

  let userId: number;
  try {
    userId = Number(jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] }).sub);
  } catch {
    throw new HttpError(401, "Not Authenticated");
  }

  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw new HttpError(401, "Not Authenticated");
  res.locals.userId = user.id;
  next();
};

export const currentUserId = (res: Response): number => res.locals.userId;
