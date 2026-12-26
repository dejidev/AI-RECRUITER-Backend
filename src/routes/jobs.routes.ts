import { Router } from "express";
import * as jobs from "../controllers/jobs.controller.js";
import { requireAuth } from "../middleware/auth.js";

export const jobsRouter = Router();
jobsRouter.use(requireAuth);

jobsRouter.get("/", jobs.listJobs);
jobsRouter.post("/", jobs.createJob);
jobsRouter.get("/:id", jobs.getJob);
jobsRouter.put("/:id", jobs.updateJob);
jobsRouter.delete("/:id", jobs.deleteJob);
