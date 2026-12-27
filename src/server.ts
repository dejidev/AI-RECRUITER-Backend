import { app } from "./app.js";
import { env } from "./env.js";
import { db } from "./lib/db.js";
import { logger } from "./lib/logger.js";

const server = app.listen(env.PORT, (err) => {
  if (err) {
    logger.fatal({ err }, `Could not start on port ${env.PORT}`);
    process.exit(1);
  }
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info(`${signal} received, shutting down`);
    server.close(() => void db.$disconnect());
  });
}
