import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { sendSignUpAttemptEmail, sendVerificationEmail } from "../src/services/account-emails.service.js";
import { call, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// The account emails the worker sends, and the jobs sign-up queues for them. Emails go to
// the memory sender (EMAIL_DRIVER=memory in the test settings).

const api = startApi();
const emails = testEmails("emails");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const signUp = (email: string, password = TEST_PASSWORD) =>
  call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password } });

/** The jobs queued for this user: their names and data, oldest first. */
async function jobsFor(userId: string) {
  return db.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job WHERE data->>'userId' = ${userId} ORDER BY created_on`;
}

const sentTo = (address: string) => outbox.sent.filter((e) => e.to === address);

test("sign-up queues a verification email carrying only the user's id", async () => {
  const email = emails.next();
  assert.equal((await signUp(email)).status, 202);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  assert.deepEqual(await jobsFor(user.id), [{ name: "email.verify-address", data: { userId: user.id } }]);
});

test("sign-up with a used address queues a notice to its owner, at most once an hour", async () => {
  const email = emails.next();
  await signUp(email);
  const owner = await db.user.findUniqueOrThrow({ where: { email } });

  assert.equal((await signUp(email, "another long password")).status, 202);
  assert.equal((await signUp(email.toUpperCase(), "and a third password")).status, 202);
  assert.deepEqual(await jobsFor(owner.id), [
    { name: "email.verify-address", data: { userId: owner.id } },
    { name: "email.sign-up-attempt", data: { userId: owner.id } },
  ]);
});

test("the verification email goes to the account's address, with a working link", async () => {
  const user = await db.user.create({ data: { email: emails.next(), name: "Ada Obi", passwordHash: "salt:key" } });
  const outcome = await sendVerificationEmail(user.id);
  assert.equal(outcome.sent, true);

  const [sent] = sentTo(user.email);
  assert.ok(sent);
  assert.equal(sent.subject, "Confirm your email address");
  assert.equal(sent.idempotencyKey, undefined);
  const token = /verify-email\?token=([\w-]+)/.exec(sent.text)?.[1];
  assert.ok(token, "the email has a link with a token");
  const row = await db.emailToken.findUniqueOrThrow({ where: { tokenHash: hashLinkToken(token) } });
  assert.equal(row.userId, user.id);
  assert.equal(row.purpose, "verify_email");
  assert.ok(!JSON.stringify(outcome).includes(user.email), "the job's output has no address");
});

test("no verification email for a confirmed address or a deleted account", async () => {
  const user = await db.user.create({
    data: { email: emails.next(), name: "Ada Obi", passwordHash: "salt:key", emailVerifiedAt: new Date() },
  });
  assert.deepEqual(await sendVerificationEmail(user.id), { sent: false, reason: "the address is confirmed already" });
  assert.equal(sentTo(user.email).length, 0);
  assert.equal(await db.emailToken.count({ where: { userId: user.id } }), 0);

  await db.user.delete({ where: { id: user.id } });
  assert.deepEqual(await sendVerificationEmail(user.id), { sent: false, reason: "the account was deleted" });
});

test("the sign-up notice goes to the owner, without a verification link, keyed to its job", async () => {
  const user = await db.user.create({ data: { email: emails.next(), name: "Ada Obi", passwordHash: "salt:key" } });
  assert.equal((await sendSignUpAttemptEmail(user.id, "job-1")).sent, true);
  const [sent] = sentTo(user.email);
  assert.ok(sent);
  assert.equal(sent.subject, "Someone tried to sign up with your email address");
  assert.equal(sent.idempotencyKey, "sign-up-attempt/job-1");
  assert.ok(!sent.text.includes("verify-email"));
  assert.equal(await db.emailToken.count({ where: { userId: user.id } }), 0);
});
