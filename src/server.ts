import { app } from "./app.js";
import { env } from "./env.js";
import { db } from "./lib/db.js";
import { logger } from "./lib/logger.js";
import { stopQueue } from "./lib/queue.js";
import { flushSentry, initSentry } from "./lib/sentry.js";

// Normally already done by `--import ./dist/instrument.js`; this covers a start without it.
initSentry();

const server = app.listen(env.PORT, (err) => {
  if (err) {
    logger.fatal({ err }, `Could not start on port ${env.PORT}`);
    process.exit(1);
  }
  logger.info(`API listening on http://localhost:${env.PORT}`);
  logger.info(env.SENTRY_DSN ? `Sentry is on (${env.SENTRY_ENVIRONMENT})` : "Sentry is off: no SENTRY_DSN");
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await stopQueue();
      await db.$disconnect();
      await flushSentry();
    });
  });
}
