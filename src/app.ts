import cors from "cors";
import express, { Router } from "express";
import helmet from "helmet";
import { env } from "./env.js";
import { db } from "./lib/db.js";
import { ok } from "./lib/http.js";
import { requireAuth } from "./middleware/auth.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { authRouter } from "./modules/auth/routes.js";
import { applicationsRouter } from "./modules/applications/routes.js";
import { jobsRouter } from "./modules/jobs/routes.js";

export const app = express();
app.set("trust proxy", env.TRUST_PROXY);
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGINS }));
app.use(express.json({ limit: "200kb" }));

app.get("/health", async (_req, res) => {
  await db.$queryRaw`SELECT 1`;
  ok(res, { message: "OK" });
});

const api = Router();
api.use("/auth/email", authRouter);
api.use("/job", jobsRouter);
api.use("/apply", applicationsRouter);

// Placeholder until AI matching exists: the dashboard asks for this list on load.
api.get("/role-matching/list", requireAuth, (_req, res) => {
  const meta = {
    currentPage: 1,
    hasNextPage: false,
    hasPreviousPage: false,
    pageSize: 0,
    totalPages: 0,
    totalRecords: 0,
  };
  ok(res, { data: [], meta });
});

app.use("/interface", api);
app.use(notFound);
app.use(errorHandler);
