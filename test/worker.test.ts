import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import type { JobWithMetadata } from "pg-boss";
import { createBoss, sendJob, stopQueue } from "../src/lib/queue.js";
import { fakeSentry } from "./fake-sentry.js";

// Milestone 7's "done when": a test job runs in the worker. Starts the real worker as its own
// process, loaded the way `npm run worker` loads it, on the test database, with Sentry
// pointed at a fake Sentry server on this machine.

const sentry = await fakeSentry();
const reader = createBoss("api");
let worker: ChildProcess | undefined;
let output = "";

after(async () => {
  worker?.kill();
  await reader.stop({ graceful: false });
  await stopQueue();
  await sentry.close();
});

/** The worker's log lines (JSON), for one job. */
const logsFor = (jobId: string) =>
  output
    .split("\n")
    .filter((line) => line.includes(jobId))
    .map((line) => JSON.parse(line) as { level: number; msg: string; attempt: number });

async function waitFor(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    assert.ok(worker?.exitCode === null, `the worker stopped while waiting for ${what}:\n${output}`);
    assert.ok(Date.now() < until, `timed out waiting for ${what}:\n${output}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** Waits until the job has completed or failed for good. */
async function settled(jobId: string) {
  let job: JobWithMetadata<unknown> | null = null;
  await waitFor(async () => {
    job = await reader.getJobById("system.ping", jobId);
    return job?.state === "completed" || job?.state === "failed";
  }, `job ${jobId} to finish`);
  return job!;
}

test("a test job runs in the worker, and its answer is saved", async () => {
  await reader.start();
  worker = spawn(process.execPath, ["--import", "tsx", "--import", "./src/instrument.ts", "src/worker.ts"], {
    env: { ...process.env, SENTRY_DSN: sentry.dsn, SENTRY_ENVIRONMENT: "test", LOG_LEVEL: "info", LOG_FORMAT: "json" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  worker.stdout!.on("data", (d) => (output += d));
  worker.stderr!.on("data", (d) => (output += d));
  await waitFor(() => output.includes("Worker started"), "the worker to start");

  const message = `ping ${randomUUID()}`;
  const jobId = await sendJob("system.ping", { message });
  const job = await settled(jobId);

  assert.equal(job.state, "completed");
  assert.deepEqual(job.output, { pong: message });
  assert.deepEqual(
    logsFor(jobId).map((l) => [l.msg, l.attempt]),
    [["Job system.ping done", 1]],
  );
});

test("a failing job is retried, then fails, and only its last failure goes to Sentry", async () => {
  const jobId = await sendJob("system.ping", { message: "doomed", fail: true });
  const job = await settled(jobId);

  assert.equal(job.state, "failed");
  assert.equal(job.retryCount, 1, "tried twice: once, then one retry");
  assert.deepEqual(
    logsFor(jobId).map((l) => [l.msg, l.attempt]),
    [
      ["Job system.ping failed; it will be retried", 1],
      ["Job system.ping failed on its last attempt", 2],
    ],
  );

  await sentry.nextEvent();
  await new Promise((r) => setTimeout(r, 1_000));
  const reports = sentry.events.filter((e) => e.tags?.job_id === jobId);
  assert.equal(reports.length, 1, "one report, for the last attempt");
  assert.equal(reports[0]!.tags.job, "system.ping");
  assert.match(reports[0]!.exception.values[0].value, /failed on purpose/);
});

test(
  "asked to stop, the worker finishes and exits cleanly",
  { skip: process.platform === "win32" ? "Windows can't send a process SIGTERM" : false },
  async () => {
    const exited = new Promise<number | null>((resolve) => worker!.once("exit", (code) => resolve(code)));
    worker!.kill("SIGTERM");
    assert.equal(await exited, 0);
    assert.match(output, /Worker stopped/);
  },
);
