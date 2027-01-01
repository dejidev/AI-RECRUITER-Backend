import { db } from "./lib/db.js";
import { logger } from "./lib/logger.js";
import { createBoss, prepareQueues, prepareSchedules } from "./lib/queue.js";
import { flushSentry, initSentry, reportError } from "./lib/sentry.js";
import { handlers } from "./queue/handlers.js";
import type { JobWithMetadata } from "pg-boss";
import type { JobData, JobName } from "./queue/jobs.js";
import { runJob } from "./queue/run-job.js";

// The background worker: a second process from the same code, started with `npm run worker`.
// It runs queued jobs, queues the scheduled ones (queue/jobs.ts), and does the queue's upkeep.
// The API only sends jobs.

// Normally already done by `--import ./dist/instrument.js`; this covers a start without it.
initSentry();

/** How long a stop waits for running jobs to finish before giving up on them. */
const STOP_TIMEOUT_MS = 30_000;

const boss = createBoss("worker");

/**
 * Runs jobs of one kind. The data's type comes from queue/jobs.ts, which the queue can't know.
 * While jobs keep coming, the next is fetched at once (burstWhenBatchFull); by default
 * pg-boss waits 2 seconds between jobs, so 300 sign-ups took 10 minutes to get their emails.
 */
async function workOn<N extends JobName>(name: N) {
  await boss.work(name, { includeMetadata: true, burstWhenBatchFull: true }, async ([job]) =>
    runJob(name, job as JobWithMetadata<JobData[N]>),
  );
}

try {
  // A few tries, so a slow or briefly unreachable database doesn't stop the worker starting.
  await boss.start({ attempts: 5 });
  await prepareQueues(boss);
  await prepareSchedules(boss);
  for (const name of Object.keys(handlers) as JobName[]) await workOn(name);
  logger.info(`Worker started: running ${Object.keys(handlers).join(", ")}`);
} catch (err) {
  logger.fatal({ err }, "The worker could not start");
  reportError(err, { source: "worker-start" });
  await flushSentry();
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    logger.info(`${signal} received: finishing running jobs, then stopping`);
    await boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
    await db.$disconnect();
    logger.info("Worker stopped");
    await flushSentry();
    process.exit(0);
  });
}
