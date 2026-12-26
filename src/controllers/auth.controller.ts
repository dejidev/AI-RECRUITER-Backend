import type { RequestHandler } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError, ok } from "../lib/http.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { createToken } from "../middleware/auth.js";
import { signInSchema, signUpSchema } from "../schemas/auth.schema.js";

// The frontend reads the email from `userId`.
const session = (user: { id: number; email: string }, message: string) => ({
  message,
  data: { auth_provider: "email", userId: user.email },
  token: createToken(user.id),
});

export const signUp: RequestHandler = async (req, res) => {
  const input = signUpSchema.parse(req.body);
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await db.user.create({ data: { email: input.email, passwordHash } });
    ok(res, session(user, "Account created"), 201);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "Account already exists. Please sign in instead.");
    }
    throw err;
  }
};

// Checked when the email is unknown, so both cases take the same time.
const dummyHash = hashPassword("not a real password");

export const signIn: RequestHandler = async (req, res) => {
  const input = signInSchema.parse(req.body);
  const user = await db.user.findUnique({ where: { email: input.email } });
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !valid) throw new HttpError(401, "Invalid Credentials");
  ok(res, session(user, "Signed in"));
};
