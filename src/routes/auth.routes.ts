import { Router } from "express";
import * as auth from "../controllers/auth.controller.js";
import { limit } from "../middleware/rate-limit.js";

export const authRouter = Router();
authRouter.use(limit(20, 15));

authRouter.post("/sign-up", auth.signUp);
authRouter.post("/sign-in", auth.signIn);
