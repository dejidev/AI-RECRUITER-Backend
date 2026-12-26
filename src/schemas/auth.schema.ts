import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email"));

export const signUpSchema = z.object({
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

export const signInSchema = z.object({ email, password: z.string().min(1).max(128) });
