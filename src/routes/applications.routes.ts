import { Router } from "express";
import * as applications from "../controllers/applications.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import { upload } from "../middleware/upload.js";

export const applicationsRouter = Router();

// Public: candidates apply without an account. The job is checked before the file is accepted.
applicationsRouter.post(
  "/:identifier/upload-resume",
  limit(20, 60),
  applications.checkJobIsOpen,
  upload.single("resume"),
  applications.apply,
);

// Recruiters only.
applicationsRouter.get("/", requireAuth, applications.listApplications);
applicationsRouter.put("/:id", requireAuth, applications.updateApplication);
applicationsRouter.get("/:id/resume", requireAuth, applications.downloadResume);
