import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./env.js";
import { db } from "./lib/db.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requestLogger } from "./middleware/request-logger.js";
import { v1Router } from "./routes/index.js";

export const app = express();
app.set("trust proxy", env.TRUST_PROXY);
// First, so every request gets an id and a log line, even ones refused later.
app.use(requestLogger);
app.use(helmet());
// credentials: browsers send the refresh token cookie only if the API allows it.
// X-Request-Id is exposed so the frontend can show it when something goes wrong.
app.use(cors({ origin: env.CORS_ORIGINS, credentials: true, exposedHeaders: ["X-Request-Id"] }));
app.use(express.json({ limit: "200kb" }));

// For the host's checks: answers only when the server and the database both work.
app.get("/health", async (_req, res) => {
  await db.$queryRaw`SELECT 1`;
  res.json({ status: "ok" });
});

// The API. Every endpoint goes under /v1.
app.use("/v1", v1Router);

app.use(notFound);
app.use(errorHandler);
