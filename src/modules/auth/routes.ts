import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { db } from "../../lib/db.js";
import { HttpError, ok } from "../../lib/http.js";
import { createToken } from "../../middleware/auth.js";
import { limit } from "../../middleware/rate-limit.js";
import { hashPassword, verifyPassword } from "./password.js";

export const authRouter = Router();
authRouter.use(limit(20, 15));

const email = z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email"));

const signUpSchema = z.object({
  email,
  password: z
    .string()
    .min(8, "must be at least 8 characters")
    .max(128)
    .regex(/[a-z]/, "needs a lowercase letter")
    .regex(/[A-Z]/, "needs an uppercase letter")
    .regex(/\d/, "needs a number")
    .regex(/[^A-Za-z\d]/, "needs a special character"),
});
const signInSchema = z.object({ email, password: z.string().min(1).max(128) });

// The frontend reads the email from `userId`.
const session = (user: { id: number; email: string }, message: string) => ({
  message,
  data: { auth_provider: "email", userId: user.email },
  token: createToken(user.id),
});

authRouter.post("/sign-up", async (req, res) => {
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
});

// Checked when the email is unknown, so both cases take the same time.
const dummyHash = hashPassword("not a real password");

authRouter.post("/sign-in", async (req, res) => {
  const input = signInSchema.parse(req.body);
  const user = await db.user.findUnique({ where: { email: input.email } });
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !valid) throw new HttpError(401, "Invalid Credentials");
  ok(res, session(user, "Signed in"));
});
