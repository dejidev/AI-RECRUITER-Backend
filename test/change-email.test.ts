import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { CHANGE_EMAIL_MESSAGE } from "../src/schemas/auth.schema.js";
import {
  sendEmailChangedNotice,
  sendEmailChangeLink,
  sendEmailChangeUndoneEmail,
  sendEmailTakenNotice,
} from "../src/services/account-emails.service.js";
import { call, signedInUser, signIn, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Changing the email address: asking for it, the emails, confirming with the link sent to
// the new address, and undoing it from the old one. Emails go to the memory sender
// (EMAIL_DRIVER=memory).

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
const undo = (token: string) => call(api.base, "/v1/me/change-email/undo", { body: { token } });
const refresh = (refreshToken: string) => call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });
const markConfirmed = (userId: string) =>
  db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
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

/** Changes the user's email to a fresh address, and returns the undo link from the notice to the old one. */
async function changedWithUndo(user: { userId: string; email: string }) {
  const { newEmail, token } = await linkFor(user);
  assert.equal((await confirm(token)).status, 204);
  assert.equal((await sendEmailChangedNotice(user.userId, user.email, newEmail)).sent, true);
  const notice = outbox.sent.filter((e) => e.to === user.email && e.subject === "Your email address was changed");
  assert.equal(notice.length, 1);
  const undoToken = /\/undo-email-change\?token=([\w-]+)/.exec(notice[0]?.text ?? "")?.[1];
  assert.ok(undoToken, "the notice has the undo link");
  return { newEmail, undoToken, notice: notice[0] };
}

test("confirming the change queues a notice to the old address only if that address was confirmed", async () => {
  const confirmed = await signedInUser(api.base, emails);
  await markConfirmed(confirmed.userId);
  const first = await linkFor(confirmed);
  assert.equal((await confirm(first.token)).status, 204);
  assert.deepEqual(await jobsFor(confirmed.userId, "email.email-changed"), [
    { userId: confirmed.userId, oldEmail: confirmed.email, newEmail: first.newEmail },
  ]);

  const unconfirmed = await signedInUser(api.base, emails);
  const second = await linkFor(unconfirmed);
  assert.equal((await confirm(second.token)).status, 204);
  assert.deepEqual(await jobsFor(unconfirmed.userId, "email.email-changed"), [], "an unconfirmed address may be someone else's");
});

test("the undo link works for 7 days; undoing puts the old address back, confirms it and signs out every device", async () => {
  const user = await signedInUser(api.base, emails);
  const other = await signIn(api.base, user.email);
  const { newEmail, undoToken, notice } = await changedWithUndo(user);
  assert.match(notice?.text ?? "", new RegExp(newEmail), "the notice names the new address");

  const row = await db.emailToken.findUniqueOrThrow({ where: { tokenHash: hashLinkToken(undoToken) } });
  assert.equal(row.purpose, "undo_email_change");
  assert.equal(row.email, newEmail, "the link is tied to the new address");
  assert.equal(row.newEmail, user.email, "and puts the old one back");
  const days = (row.expiresAt.getTime() - row.createdAt.getTime()) / 86_400_000;
  assert.ok(Math.abs(days - 7) < 0.001, `expires in 7 days, not ${days}`);

  await db.user.update({ where: { id: user.userId }, data: { emailVerifiedAt: null } });
  assert.equal((await undo(undoToken)).status, 204);
  assert.equal((await undo(undoToken)).status, 400, "the link works once");

  for (const device of [user, other]) {
    assert.equal((await call(api.base, "/v1/me", { token: device.accessToken })).status, 401, "every device is signed out");
    assert.equal((await refresh(device.refreshToken)).status, 401);
  }
  const back = await signIn(api.base, user.email);
  const me = await call(api.base, "/v1/me", { token: back.accessToken });
  assert.equal(me.body.email, user.email);
  assert.equal(me.body.emailVerified, true);
  assert.equal((await signInWith(newEmail)).status, 401, "the new address no longer signs in");
  assert.deepEqual(await jobsFor(user.userId, "email.email-change-undone"), [{ userId: user.userId }]);

  assert.equal((await sendEmailChangeUndoneEmail(user.userId, "job-1")).sent, true);
  const done = outbox.sent.filter((e) => e.to === user.email && e.subject === "Your email address is back");
  assert.equal(done.length, 1);
  assert.match(done[0]?.text ?? "", /\/forgot-password/, "it says to set a new password");
});

test("the undo link stops working if the old address now has an account, or the address changed again", async () => {
  const user = await signedInUser(api.base, emails);
  const first = await changedWithUndo(user);

  // Someone signs up with the old address meanwhile.
  const signUp = await call(api.base, "/v1/auth/sign-up", {
    body: { name: "Bola Ade", email: user.email, password: TEST_PASSWORD },
  });
  assert.equal(signUp.status, 202);
  const taken = await undo(first.undoToken);
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error.code, "CONFLICT");

  await db.user.delete({ where: { email: user.email } });
  const moved = await linkFor(user);
  assert.equal((await confirm(moved.token)).status, 204);
  const stale = await undo(first.undoToken);
  assert.equal(stale.status, 400, "the link was for the address the account no longer has");
  assert.equal(stale.body.error.code, "INVALID_TOKEN");
});
