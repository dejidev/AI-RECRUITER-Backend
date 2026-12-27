import { Router } from "express";

/**
 * The new API. app.ts mounts this under /v1, and each feature adds its router here
 * as it is built, for example `v1Router.use("/auth", authRouter)` in milestone 8.
 * Until then it is empty, so every /v1 path answers 404 in the standard error format.
 */
export const v1Router = Router();
