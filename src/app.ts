import cors from "cors";
import express, { Router } from "express";
import helmet from "helmet";
import { env } from "./env.js";
import { db } from "./lib/db.js";
import { ok } from "./lib/http.js";
import { requireAuth } from "./middleware/auth.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requestLogger } from "./middleware/request-logger.js";
import { authRouter } from "./routes/auth.routes.js";
import { applicationsRouter } from "./routes/applications.routes.js";
import { v1Router } from "./routes/index.js";
import { jobsRouter } from "./routes/jobs.routes.js";

export const app = express();
app.set("trust proxy", env.TRUST_PROXY);
// First, so every request gets an id and a log line, even ones refused later.
app.use(requestLogger);
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGINS }));
app.use(express.json({ limit: "200kb" }));

app.get("/health", async (_req, res) => {
  await db.$queryRaw`SELECT 1`;
  ok(res, { message: "OK" });
});

// The new API. Every new endpoint goes under /v1.
app.use("/v1", v1Router);

// The prototype API, deleted in milestone 4. Don't add anything here.
const prototype = Router();
prototype.use("/auth/email", authRouter);
prototype.use("/job", jobsRouter);
prototype.use("/apply", applicationsRouter);

// Placeholder until AI matching exists: the dashboard asks for this list on load.
prototype.get("/role-matching/list", requireAuth, (_req, res) => {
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

app.use("/interface", prototype);
app.use(notFound);
app.use(errorHandler);
