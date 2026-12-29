import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { CHANGE_EMAIL_MESSAGE } from "../src/schemas/auth.schema.js";
import { sendEmailChangeLink, sendEmailTakenNotice } from "../src/services/account-emails.service.js";
import { call, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Changing the email address: asking for it, the emails, and confirming with the link sent
// to the new address. Emails go to the memory sender (EMAIL_DRIVER=memory).

const api = startApi();
const emails = testEmails("change-email");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const changeEmail = (accessToken: string, body: { password: string; newEmail: string }) =>
  call(api.base, "/v1/me/change-email", { token: accessToken, body });
const confirm = (token: string) => call(api.base, "/v1/me/change-email/confirm", { body: { token } });
const signInWith = (email: string) =>
  call(api.base, "/v1/auth/sign-in", { body: { email, password: TEST_PASSWORD } });

/** The jobs queued about this user, oldest first. */
async function jobsFor(userId: string, name: string) {
  const rows = await db.$queryRaw<{ data: unknown }[]>`
    SELECT data FROM pgboss.job WHERE name = ${name} AND data->>'userId' = ${userId} ORDER BY created_on`;
  return rows.map((r) => r.data);
}

/** Waits until the clock is between seconds 3 and 30 of a minute, as pg-boss counts by the clock minute. */
async function earlyInAMinute() {
  while (new Date().getSeconds() < 3 || new Date().getSeconds() > 30) await sleep(500);
}

/** Sends the link for a change to a fresh address, and returns the token from the email. */
async function linkFor(user: { userId: string }) {
  const newEmail = emails.next();
  assert.equal((await sendEmailChangeLink(user.userId, newEmail)).sent, true);
  const sent = outbox.sent.filter((e) => e.to === newEmail);
  assert.equal(sent.length, 1);
  const token = /\/confirm-email-change\?token=([\w-]+)/.exec(sent[0]?.text ?? "")?.[1];
  assert.ok(token, "the email has the link");
  return { newEmail, token, email: sent[0] };
}

test("changing the email needs the password and a different address, and queues one link a minute", async () => {
  const user = await signedInUser(api.base, emails);
  const newEmail = emails.next();

  const wrong = await changeEmail(user.accessToken, { password: "not the password", newEmail });
  assert.equal(wrong.status, 400);
  assert.deepEqual(wrong.body.error.details, [{ field: "password", message: "is wrong" }]);

  const same = await changeEmail(user.accessToken, { password: TEST_PASSWORD, newEmail: user.email.toUpperCase() });
  assert.equal(same.status, 400);
  assert.deepEqual(same.body.error.details, [{ field: "newEmail", message: "is already your email address" }]);

  const signedOut = await call(api.base, "/v1/me/change-email", { body: { password: TEST_PASSWORD, newEmail } });
  assert.equal(signedOut.status, 401);

  await earlyInAMinute();
  const ok = await changeEmail(user.accessToken, { password: TEST_PASSWORD, newEmail: ` ${newEmail.toUpperCase()} ` });
  assert.equal(ok.status, 202);
  assert.deepEqual(ok.body, { message: CHANGE_EMAIL_MESSAGE });
  assert.deepEqual(await jobsFor(user.userId, "email.change-email"), [{ userId: user.userId, newEmail }]);

  const again = await changeEmail(user.accessToken, { password: TEST_PASSWORD, newEmail: emails.next() });
  assert.equal(again.status, 202, "asking again gets the same answer");
  assert.equal((await jobsFor(user.userId, "email.change-email")).length, 1, "but no second email within the minute");

  const me = await call(api.base, "/v1/me", { token: user.accessToken });
  assert.equal(me.body.email, user.email, "the address doesn't change until the link is opened");
});

test("an address that has an account gets a notice instead of a link, and the answer is the same", async () => {
  const user = await signedInUser(api.base, emails);
  const owner = await signedInUser(api.base, emails);

  const res = await changeEmail(user.accessToken, { password: TEST_PASSWORD, newEmail: owner.email });
  assert.equal(res.status, 202);
  assert.deepEqual(res.body, { message: CHANGE_EMAIL_MESSAGE });
  assert.deepEqual(await jobsFor(owner.userId, "email.email-taken"), [{ userId: owner.userId }]);
  assert.deepEqual(await jobsFor(user.userId, "email.change-email"), [], "no link is queued");

  assert.equal((await sendEmailTakenNotice(owner.userId, "job-1")).sent, true);
  const notice = outbox.sent.filter((e) => e.to === owner.email);
  assert.equal(notice.length, 1);
  assert.equal(notice[0]?.subject, "Someone tried to use your email address");
  assert.doesNotMatch(notice[0]?.text ?? "", /token=/, "the notice has no link to change anything");
  assert.doesNotMatch(notice[0]?.text ?? "", new RegExp(user.email), "and doesn't say which account asked");
});

test("the link goes to the new address for 24 hours, and opening it changes and confirms the email", async () => {
  const user = await signedInUser(api.base, emails);
  const { newEmail, token, email } = await linkFor(user);
  assert.equal(email?.subject, "Confirm your new email address");

  const row = await db.emailToken.findUniqueOrThrow({ where: { tokenHash: hashLinkToken(token) } });
  assert.equal(row.purpose, "change_email");
  assert.equal(row.email, user.email, "the link is tied to the address the account has now");
  assert.equal(row.newEmail, newEmail);
  const hours = (row.expiresAt.getTime() - row.createdAt.getTime()) / 3_600_000;
  assert.ok(Math.abs(hours - 24) < 0.01, `expires in 24 hours, not ${hours}`);

  // Make the old address look unconfirmed, to see the change confirm the new one.
  await db.user.update({ where: { id: user.userId }, data: { emailVerifiedAt: null } });
  const res = await confirm(token);
  assert.equal(res.status, 204);

  const me = await call(api.base, "/v1/me", { token: user.accessToken });
  assert.equal(me.status, 200, "everyone stays signed in");
  assert.equal(me.body.email, newEmail);
  assert.equal(me.body.emailVerified, true);

  assert.equal((await confirm(token)).status, 400, "the link works once");
  assert.equal((await signInWith(user.email)).status, 401, "the old address no longer signs in");
  assert.equal((await signInWith(newEmail)).status, 200, "the new one does");
});

test("the link stops working if the account's address changed since, or someone took the new address", async () => {
  const user = await signedInUser(api.base, emails);
  const first = await linkFor(user);
  const second = await linkFor(user);

  // Someone signs up with the second address before it's confirmed.
  const signUp = await call(api.base, "/v1/auth/sign-up", {
    body: { name: "Bola Ade", email: second.newEmail, password: TEST_PASSWORD },
  });
  assert.equal(signUp.status, 202);
  const taken = await confirm(second.token);
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error.code, "CONFLICT");

  assert.equal((await confirm(first.token)).status, 204);
  // Only the link made for the account's address at the time works.
  const third = await linkFor(user);
  await db.user.update({ where: { id: user.userId }, data: { email: emails.next() } });
  const stale = await confirm(third.token);
  assert.equal(stale.status, 400);
  assert.equal(stale.body.error.code, "INVALID_TOKEN");
});
