import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { FORGOT_PASSWORD_MESSAGE } from "../src/schemas/auth.schema.js";
import { errorBody } from "../src/schemas/common.schema.js";
import { sendPasswordChangedEmail, sendPasswordResetEmail } from "../src/services/account-emails.service.js";
import { createEmailToken } from "../src/services/email-tokens.service.js";
import { call, signIn, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Forgetting a password: asking for a reset link, the emails, and setting a new password.
// Emails go to the memory sender (EMAIL_DRIVER=memory in the test settings); the worker
// sending them for real is tested in worker.test.ts.

const api = startApi();
const emails = testEmails("reset");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const NEW_PASSWORD = "a brand new password";
const forgot = (email: string) => call(api.base, "/v1/auth/forgot-password", { body: { email } });
const reset = (token: string, password: string) =>
  call(api.base, "/v1/auth/reset-password", { body: { token, password } });
const signInWith = (email: string, password: string) =>
  call(api.base, "/v1/auth/sign-in", { body: { email, password } });

/** The jobs queued for this user: their names and data, oldest first. */
async function jobsFor(userId: string) {
  return db.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job WHERE data->>'userId' = ${userId} ORDER BY created_on`;
}

/** Waits until the clock is between seconds 3 and 30 of a minute, as pg-boss counts by the clock minute. */
async function earlyInAMinute() {
  while (new Date().getSeconds() < 3 || new Date().getSeconds() > 30) await sleep(500);
}

test("forgot-password gives the same answer for any address, and queues a reset email only for an account, once a minute", async () => {
  const { userId, email } = await signedInUser(api.base, emails);

  const unknown = await forgot(`nobody-${randomUUID()}@test.example`);
  assert.equal(unknown.status, 202);
  assert.deepEqual(unknown.body, { message: FORGOT_PASSWORD_MESSAGE });

  await earlyInAMinute();
  const known = await forgot(`  ${email.toUpperCase()} `);
  assert.equal(known.status, 202);
  assert.deepEqual(known.body, unknown.body, "the same answer");

  // The email is queued after the answer, so wait for it.
  const resetJobs = async () => (await jobsFor(userId)).filter((j) => j.name === "email.password-reset");
  const deadline = Date.now() + 30_000; // the first job of a process also starts the queue
  while (Date.now() < deadline && (await resetJobs()).length === 0) await sleep(250);
  assert.deepEqual(await resetJobs(), [{ name: "email.password-reset", data: { userId } }]);

  const again = await forgot(email);
  assert.equal(again.status, 202, "asking again gets the same answer");
  await sleep(3_000);
  assert.equal((await resetJobs()).length, 1, "but no second email within the minute");
});

test("the reset email carries a link to the reset page that works for 1 hour", async () => {
  const { userId, email } = await signedInUser(api.base, emails);

  const outcome = await sendPasswordResetEmail(userId);
  assert.equal(outcome.sent, true);
  const sent = outbox.sent.filter((e) => e.to === email && e.subject === "Reset your password");
  assert.equal(sent.length, 1);
  const token = /\/reset-password\?token=([\w-]+)/.exec(sent[0]?.text ?? "")?.[1];
  assert.ok(token, "the email has the link");

  const row = await db.emailToken.findUniqueOrThrow({ where: { tokenHash: hashLinkToken(token) } });
  assert.equal(row.purpose, "reset_password");
  assert.equal(row.userId, userId);
  assert.ok(Math.abs(row.expiresAt.getTime() - (Date.now() + 60 * 60 * 1000)) < 60_000, "expires in an hour");

  assert.deepEqual(await sendPasswordResetEmail(randomUUID()), { sent: false, reason: "the account was deleted" });
});

test("a reset keeps the link if the password is refused; then it sets the password, ends every session, confirms the address and queues the confirmation", async () => {
  const first = await signedInUser(api.base, emails);
  const second = await signIn(api.base, first.email);
  const user = await db.user.findUniqueOrThrow({ where: { id: first.userId } });
  assert.equal(user.emailVerifiedAt, null, "not confirmed yet");
  const token = await createEmailToken(user, "reset_password", 1);

  const name = first.email.split("@")[0] ?? "";
  const refused = await reset(token, `${name} again`);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, "VALIDATION_FAILED");
  assert.equal(refused.body.error.details[0].field, "password");

  const res = await reset(token, NEW_PASSWORD);
  assert.equal(res.status, 204, "the refused password didn't use up the link");

  assert.equal((await signInWith(first.email, TEST_PASSWORD)).status, 401, "the old password no longer works");
  assert.equal((await signInWith(first.email, NEW_PASSWORD)).status, 200);
  for (const { refreshToken } of [first, second]) {
    const refreshed = await call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });
    assert.equal(refreshed.status, 401, "every earlier session has ended");
  }

  const updated = await db.user.findUniqueOrThrow({ where: { id: first.userId } });
  assert.ok(updated.emailVerifiedAt, "the link proved the address, so it counts as confirmed");
  const changed = (await jobsFor(first.userId)).filter((j) => j.name === "email.password-changed");
  assert.deepEqual(changed, [{ name: "email.password-changed", data: { userId: first.userId, how: "reset" } }]);

  const twice = await reset(token, "yet another password");
  assert.equal(twice.status, 400);
  assert.equal(twice.body.error.code, "INVALID_TOKEN", "each link works once");
});

test("only a reset link resets: verification links, expired links and made-up tokens are refused", async () => {
  const { userId, email } = await signedInUser(api.base, emails);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });

  for (const token of [
    await createEmailToken(user, "verify_email", 24),
    await createEmailToken(user, "reset_password", -1),
    "made-up-token",
  ]) {
    const res = await reset(token, NEW_PASSWORD);
    assert.equal(res.status, 400);
    assert.ok(errorBody.safeParse(res.body).success, "matches the API docs");
    assert.equal(res.body.error.code, "INVALID_TOKEN");
  }
  assert.equal((await signInWith(email, TEST_PASSWORD)).status, 200, "the password is unchanged");
});

test("the confirmation email says how the password changed, and where to go if it wasn't them", async () => {
  const { userId, email } = await signedInUser(api.base, emails);

  assert.equal((await sendPasswordChangedEmail(userId, "reset", "job-1")).sent, true);
  assert.equal((await sendPasswordChangedEmail(userId, "change", "job-2")).sent, true);
  const [byReset, byChange] = outbox.sent.filter((e) => e.to === email && e.subject === "Your password was changed");
  assert.match(byReset?.text ?? "", /every device was signed out/);
  assert.match(byChange?.text ?? "", /every other device was signed out/);
  for (const sent of [byReset, byChange]) assert.match(sent?.text ?? "", /\/forgot-password/);
  assert.equal(byReset?.idempotencyKey, "password-changed/job-1", "a retried job doesn't send it twice");
});
