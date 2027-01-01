import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import type { JobWithMetadata } from "pg-boss";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { dateInLagos } from "../src/schemas/jobs.schema.js";
import { createBoss, sendJob, stopQueue } from "../src/lib/queue.js";
import { call, signIn, startApi, TEST_PASSWORD, testEmails } from "./api.js";
import { fakeResend } from "./fake-resend.js";
import { fakeSentry } from "./fake-sentry.js";
import { ownerWithCompany } from "./team.js";

// Jobs through the real worker, started as its own process the way `npm run worker` starts
// it, on the test database, with Sentry and Resend replaced by fake servers on this machine.
// Milestone 7's "done when" (a test job runs in the worker) and milestone 9's (verification
// works end to end with a fake email provider), and password reset end to end. All in one file, so only one worker runs
// during the tests: two would take each other's jobs.

const sentry = await fakeSentry();
const resend = await fakeResend();
const reader = createBoss("api");
const api = startApi();
const emails = testEmails("worker");
const accountIds: string[] = [];
let worker: ChildProcess | undefined;
let output = "";

after(async () => {
  worker?.kill();
  await reader.stop({ graceful: false });
  await api.close();
  await stopQueue();
  await sentry.close();
  await resend.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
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
    env: {
      ...process.env,
      SENTRY_DSN: sentry.dsn,
      SENTRY_ENVIRONMENT: "test",
      LOG_LEVEL: "info",
      LOG_FORMAT: "json",
      EMAIL_DRIVER: "resend",
      EMAIL_FROM: "AI Recruiter <hello@test.example>",
      RESEND_API_KEY: "re_test_key",
      RESEND_BASE_URL: resend.baseUrl,
    },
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

/** The token in an email's verification link. */
function tokenIn(text: string) {
  const token = /\/verify-email\?token=([\w-]+)/.exec(text)?.[1];
  assert.ok(token, "the email has a verification link");
  return token;
}

const getMe = (token: string) => call(api.base, "/v1/me", { token });
const verify = (token: string) => call(api.base, "/v1/auth/verify-email", { body: { token } });
const resendLink = (token: string) => call(api.base, "/v1/auth/verify-email/resend", { method: "POST", token });

test("verification end to end: sign up, the worker emails a link through Resend, the link confirms", async () => {
  const email = emails.next();
  const signUp = await call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password: TEST_PASSWORD } });
  assert.equal(signUp.status, 202);

  const sent = await resend.emailTo(email, "Confirm your email address");
  assert.equal(sent.headers.authorization, "Bearer re_test_key");
  assert.equal(sent.body.from, "AI Recruiter <hello@test.example>");
  assert.deepEqual(sent.body.to, [email]);
  const token = tokenIn(sent.body.text);
  assert.ok(sent.body.html.includes(token), "the HTML version has the link too");

  const me = await signIn(api.base, email);
  assert.equal((await getMe(me.accessToken)).body.emailVerified, false);

  const confirmed = await verify(token);
  assert.equal(confirmed.status, 204);
  assert.equal((await getMe(me.accessToken)).body.emailVerified, true);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  assert.ok(user.emailVerifiedAt);

  const again = await verify(token);
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, "INVALID_TOKEN", "a link works once");

  const resent = await resendLink(me.accessToken);
  assert.equal(resent.status, 409);
  assert.equal(resent.body.error.code, "EMAIL_ALREADY_VERIFIED");
});

test("signing up again with the address emails its owner a notice, not a link", async () => {
  const email = emails.next();
  await call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password: TEST_PASSWORD } });
  await resend.emailTo(email, "Confirm your email address");

  await call(api.base, "/v1/auth/sign-up", { body: { name: "Someone", email, password: "someone else's password" } });
  const notice = await resend.emailTo(email, "Someone tried to sign up with your email address");
  assert.ok(!notice.body.text.includes("verify-email"), "no verification link");
  assert.match(String(notice.headers["idempotency-key"]), /^sign-up-attempt\//);
  assert.equal(resend.received.filter((r) => r.body.to.includes(email)).length, 2, "nothing else was sent");
});

test("asking for a new link sends one, at most once a minute", async () => {
  const email = emails.next();
  // Made directly, so sign-up's own email doesn't count towards the minute.
  await db.user.create({ data: { email, name: "Ada Obi", passwordHash: await hashPassword(TEST_PASSWORD) } });
  const me = await signIn(api.base, email);

  // The minute is counted by the clock (:00 to :59). Start early in one, so both asks fall in it.
  while (Date.now() % 60_000 < 3_000 || Date.now() % 60_000 > 30_000) await new Promise((r) => setTimeout(r, 500));
  const first = await resendLink(me.accessToken);
  assert.equal(first.status, 202);
  assert.deepEqual(first.body, { message: "A new link is on its way. It expires in 24 hours." });
  const second = await resendLink(me.accessToken);
  assert.equal(second.status, 429);
  assert.equal(second.body.error.code, "RATE_LIMITED");

  const sent = await resend.emailTo(email, "Confirm your email address");
  assert.equal((await verify(tokenIn(sent.body.text))).status, 204);
  assert.equal((await getMe(me.accessToken)).body.emailVerified, true);
});

test("password reset end to end: the worker emails a link, the link sets a new password, and the owner is told", async () => {
  const email = emails.next();
  // Made directly, so there's no verification email: the reset link confirms the address.
  await db.user.create({ data: { email, name: "Ada Obi", passwordHash: await hashPassword(TEST_PASSWORD) } });
  const before = await signIn(api.base, email);

  assert.equal((await call(api.base, "/v1/auth/forgot-password", { body: { email } })).status, 202);
  const sent = await resend.emailTo(email, "Reset your password");
  const token = /\/reset-password\?token=([\w-]+)/.exec(sent.body.text)?.[1];
  assert.ok(token, "the email has a reset link");

  const newPassword = "a fresh new password";
  const reset = await call(api.base, "/v1/auth/reset-password", { body: { token, password: newPassword } });
  assert.equal(reset.status, 204);
  assert.equal((await getMe(before.accessToken)).status, 401, "the old session has ended");

  const changed = await resend.emailTo(email, "Your password was changed");
  assert.match(String(changed.headers["idempotency-key"]), /^password-changed\//);

  const signedIn = await call(api.base, "/v1/auth/sign-in", { body: { email, password: newPassword } });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.user.emailVerified, true, "the link confirmed the address");
});

test("every hour the worker expires live and paused jobs whose deadline day has ended", async () => {
  const [schedule] = await reader.getSchedules("jobs.expire");
  assert.equal(schedule?.cron, "0 * * * *");
  assert.equal(schedule?.timezone, "Africa/Lagos");

  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const leadId = (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id;
  const day = (days: number) => new Date(`${dateInLagos(new Date(Date.now() + days * 86_400_000))}T00:00:00Z`);
  const now = new Date();
  const make = (title: string, data: object) => db.job.create({ data: { accountId, leadId, title, ...data }, select: { id: true } });
  const live = { status: "published", publishedAt: now } as const;
  const jobs = {
    endedLive: await make("Ended yesterday", { ...live, deadline: day(-1) }),
    endedPaused: await make("Paused, ended", { status: "paused", publishedAt: now, deadline: day(-3) }),
    lastDay: await make("Last day today", { ...live, deadline: day(0) }),
    later: await make("Ends later", { ...live, deadline: day(5) }),
    draft: await make("A draft", { deadline: day(-1) }),
    closed: await make("Closed", { status: "closed", publishedAt: now, closedAt: now, closeReason: "filled", deadline: day(-1) }),
  };

  const jobId = await sendJob("jobs.expire", {});
  let job: JobWithMetadata<unknown> | null = null;
  await waitFor(async () => {
    job = await reader.getJobById("jobs.expire", jobId);
    return job?.state === "completed" || job?.state === "failed";
  }, "the expiry job to finish");
  assert.equal(job!.state, "completed", output);
  // How many it expired: maybe not these, if the schedule's own run got to them first.
  assert.equal(typeof (job!.output as { expired: number }).expired, "number");

  const statusOf = async (id: string) => (await db.job.findUniqueOrThrow({ where: { id } })).status;
  assert.equal(await statusOf(jobs.endedLive.id), "expired");
  assert.equal(await statusOf(jobs.endedPaused.id), "expired");
  assert.equal(await statusOf(jobs.lastDay.id), "published", "the deadline is the last day to apply");
  assert.equal(await statusOf(jobs.later.id), "published");
  assert.equal(await statusOf(jobs.draft.id), "draft");
  assert.equal(await statusOf(jobs.closed.id), "closed");
  const expired = await db.job.findUniqueOrThrow({ where: { id: jobs.endedLive.id } });
  assert.ok(expired.closedAt && expired.closedAt.getTime() >= now.getTime() - 1000, "when it expired");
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
