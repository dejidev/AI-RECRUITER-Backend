import { PgBoss, type SendOptions } from "pg-boss";
import { env } from "../env.js";
import { QUEUES, SCHEDULES, type JobData, type JobName } from "../queue/jobs.js";
import { DB_TIME_LIMITS } from "./db.js";
import { logger } from "./logger.js";
import { reportError } from "./sentry.js";

/**
 * The job queue: pg-boss, in its own `pgboss` schema of our database, which it creates and
 * upgrades by itself. It uses the direct database URL: Neon's pooler doesn't support all of
 * what it needs. The API only sends jobs; the worker (src/worker.ts) runs them and does
 * pg-boss's upkeep.
 */
export function createBoss(role: "api" | "worker") {
  const boss = new PgBoss({
    connectionString: env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL,
    schema: "pgboss",
    application_name: `ai-recruiter-${role}`,
    instanceName: role,
    connectionTimeoutMillis: DB_TIME_LIMITS.connectMs,
    max: role === "worker" ? 10 : 3,
    // Upkeep (expiring, retrying and deleting old jobs) and schedules run in the worker only.
    supervise: role === "worker",
    schedule: role === "worker",
  });
  // pg-boss reports problems it recovers from, such as a dropped connection, as events.
  // Without a listener, Node would treat them as crashes.
  boss.on("error", (err) => {
    logger.error({ err }, "Job queue error");
    reportError(err, { source: `queue-${role}` });
  });
  return boss;
}

/**
 * Creates any missing queue and puts back the settings in QUEUES where they differ. One
 * query when nothing has changed: this runs before the first job of each process, and a
 * query per queue made that first job slow to queue.
 */
export async function prepareQueues(boss: PgBoss) {
  const current = new Map((await boss.getQueues(Object.keys(QUEUES))).map((q) => [q.name, q]));
  for (const [name, options] of Object.entries(QUEUES)) {
    const queue = current.get(name);
    if (!queue) {
      await boss.createQueue(name, options);
    } else if (Object.entries(options).some(([key, value]) => queue[key as keyof typeof queue] !== value)) {
      await boss.updateQueue(name, options);
    }
  }
}

/**
 * Puts the timetable in SCHEDULES in place, and drops schedules no longer listed. For the
 * worker, after prepareQueues. A run missed while no worker was up (a deploy) is made up
 * once, when the worker starts.
 */
export async function prepareSchedules(boss: PgBoss) {
  for (const { name, cron } of SCHEDULES) await boss.schedule(name, cron, {}, { tz: "Africa/Lagos", missed: "once" });
  const listed = new Set(SCHEDULES.map((s) => s.name as string));
  for (const schedule of await boss.getSchedules()) {
    if (!listed.has(schedule.name)) await boss.unschedule(schedule.name, schedule.key);
  }
}

let apiQueue: Promise<PgBoss> | undefined;

/** The API's connection to the queue, started on first use. */
function queue() {
  apiQueue ??= (async () => {
    const boss = await createBoss("api").start();
    await prepareQueues(boss);
    return boss;
  })().catch((err: unknown) => {
    apiQueue = undefined; // try again next time instead of failing forever
    throw err;
  });
  return apiQueue;
}

/** Queues a job for the worker. Returns the job's id. */
export async function sendJob<N extends JobName>(name: N, data: JobData[N], options?: SendOptions) {
  const id = await (await queue()).send(name, data, options);
  if (!id) throw new Error(`The queue didn't accept the ${name} job`);
  return id;
}

/**
 * Queues a job unless one with the same key was queued in the last `seconds`, such as one
 * email per user per hour. Returns the job's id, or null if it was skipped.
 */
export async function sendJobOnce<N extends JobName>(
  name: N,
  data: JobData[N],
  { key, seconds }: { key: string; seconds: number },
): Promise<string | null> {
  return (await queue()).sendThrottled(name, data, null, seconds, key);
}

/** Stops the API's queue connection, if it was started. */
export async function stopQueue() {
  if (!apiQueue) return;
  const boss = await apiQueue.catch(() => undefined);
  apiQueue = undefined;
  await boss?.stop({ graceful: false });
}

/**
 * Queues an email. If the queue fails, the request still succeeds (the account exists, the
 * password has changed...), so the failure is logged and reported instead.
 */
export async function queueEmail(send: () => Promise<unknown>, source = "sign-up") {
  try {
    await send();
  } catch (err) {
    logger.error({ err, source }, "Could not queue an email");
    reportError(err, { source });
  }
}
