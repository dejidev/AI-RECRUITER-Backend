import type { JobWithMetadata } from "pg-boss";
import { logger } from "../lib/logger.js";
import { reportError } from "../lib/sentry.js";
import { handlers, type Handler } from "./handlers.js";
import type { JobData, JobName } from "./jobs.js";

/**
 * Runs one job's handler with a log line for each attempt. A failure is thrown back to the
 * queue, which retries it; only the last attempt's failure goes to Sentry, so a job that
 * succeeds on a retry doesn't raise an alert.
 */
export async function runJob<N extends JobName>(name: N, job: JobWithMetadata<JobData[N]>) {
  const handler = handlers[name] as Handler<N>;
  const attempt = job.retryCount + 1;
  const lastAttempt = job.retryCount >= job.retryLimit;
  const context = { job: name, jobId: job.id, attempt };
  const started = Date.now();
  try {
    const output = await handler(job);
    logger.info({ ...context, ms: Date.now() - started }, `Job ${name} done`);
    return output;
  } catch (err) {
    if (lastAttempt) {
      logger.error({ ...context, err }, `Job ${name} failed on its last attempt`);
      reportError(err, { job: name, job_id: job.id });
    } else {
      logger.warn({ ...context, err }, `Job ${name} failed; it will be retried`);
    }
    throw err;
  }
}
