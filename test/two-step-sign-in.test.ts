import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { codeAt, stepAt } from "../src/lib/totp.js";
import { signedInBody, twoStepChallengeBody } from "../src/schemas/auth.schema.js";
import { sendTwoStepEmail } from "../src/services/account-emails.service.js";
import { call, refreshCookie, type Reply, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Signing in with two-step verification on: the challenge, an authenticator code or a
// recovery code, and the limits.

const api = startApi();
const emails = testEmails("two-step-sign-in");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const signInWith = (email: string, password = TEST_PASSWORD) =>
  call(api.base, "/v1/auth/sign-in", { body: { email, password } });
const secondStep = (challengeToken: string, code: string) =>
  call(api.base, "/v1/auth/sign-in/two-step", { body: { challengeToken, code } });
const secondStepWith = (body: Record<string, string>) => call(api.base, "/v1/auth/sign-in/two-step", { body });

function fromBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
}

/**
 * A user with two-step on. Turning it on used the code for the current 30 seconds, so the
 * code to sign in with is the next one, which is accepted early for a fast phone clock.
 */
async function twoStepUser() {
  const user = await signedInUser(api.base, emails);
  const { secret } = (await call(api.base, "/v1/me/two-step/setup", { method: "POST", token: user.accessToken })).body;
  const bytes = fromBase32(secret);
  const on = await call(api.base, "/v1/me/two-step/enable", {
    token: user.accessToken,
    body: { password: TEST_PASSWORD, code: codeAt(bytes, stepAt(new Date())) },
  });
  assert.equal(on.status, 200);
  const recoveryCodes: string[] = on.body.recoveryCodes;
  return { ...user, recoveryCodes, nextCode: () => codeAt(bytes, stepAt(new Date()) + 1) };
}

const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const failuresFor = async (email: string) => {
  const key = `email:${createHash("sha256").update(email).digest("hex")}`;
  return (await db.signInThrottle.findUnique({ where: { key } }))?.failures ?? 0;
};
const deviceCookieOf = (res: Reply) => res.headers.getSetCookie().find((c) => c.startsWith("device_id="));

async function newSignInJobs(userId: string) {
  return db.$queryRaw<{ data: { sessionId: string } }[]>`
    SELECT data FROM pgboss.job WHERE name = 'email.new-sign-in' AND data->>'userId' = ${userId}`;
}

test("with two-step on, the password gives a challenge instead of tokens, and a code finishes signing in", async () => {
  const user = await twoStepUser();
  const sessionsBefore = await db.session.count({ where: { userId: user.userId } });

  const first = await signInWith(user.email);
  assert.equal(first.status, 202);
  assert.ok(twoStepChallengeBody.safeParse(first.body).success, "matches the API docs");
  const minutes = (Date.parse(first.body.expiresAt) - Date.now()) / 60_000;
  assert.ok(minutes > 3 && minutes <= 5, `lasts 5 minutes, not ${minutes}`);
  assert.equal(refreshCookie(first), null, "no session yet");
  assert.equal(deviceCookieOf(first), undefined, "the device cookie comes after the second step");
  assert.equal(await db.session.count({ where: { userId: user.userId } }), sessionsBefore);
  assert.deepEqual(await newSignInJobs(user.userId), [], "nothing is announced before the second step");

  const code = user.nextCode();
  const done = await secondStep(first.body.challengeToken, code);
  assert.equal(done.status, 200);
  assert.ok(signedInBody.safeParse(done.body).success, "the same answer as a sign-in without two-step");
  assert.equal(done.body.user.twoStepEnabled, true);
  assert.ok(refreshCookie(done)?.value, "the refresh cookie is set");
  assert.ok(deviceCookieOf(done), "and the device cookie");
  assert.equal((await call(api.base, "/v1/me", { token: done.body.accessToken })).status, 200);
  const jobs = await newSignInJobs(user.userId);
  assert.equal(jobs.length, 1, "a new device is announced once signed in");
  assert.equal(jobs[0]?.data.sessionId, refreshCookie(done)?.value.split(".")[0]);

  assert.equal((await secondStep(first.body.challengeToken, code)).status, 401, "a challenge works once");
  const again = await signInWith(user.email);
  const replay = await secondStep(again.body.challengeToken, code);
  assert.equal(replay.status, 400, "and so does a code");
  assert.deepEqual(replay.body.error.details, [{ field: "code", message: "is wrong or expired" }]);
});

test("wrong codes count as failed sign-ins, and a challenge allows 5", async () => {
  const user = await twoStepUser();
  const { challengeToken } = (await signInWith(user.email)).body;
  for (let i = 1; i <= 5; i++) {
    const res = await secondStep(challengeToken, wrongCode(user.nextCode()));
    assert.equal(res.status, 400, `wrong code ${i}`);
  }
  assert.equal(await failuresFor(user.email), 5, "each counted for the email");
  assert.equal((await secondStep(challengeToken, user.nextCode())).status, 401, "out of tries, even with the right code");

  // The right password alone doesn't clear the count, or each new challenge would allow 5 more.
  await sleep(1_500); // the wait after 5 failures
  const next = await signInWith(user.email);
  assert.equal(next.status, 202);
  assert.equal(await failuresFor(user.email), 5);
  assert.equal((await secondStep(next.body.challengeToken, user.nextCode())).status, 200);
  assert.equal(await failuresFor(user.email), 0, "finishing the sign-in clears it");
});

test("an unknown or expired challenge is refused, and a malformed code isn't counted", async () => {
  const user = await twoStepUser();
  assert.equal((await secondStep("not-a-real-challenge", user.nextCode())).status, 401);

  const { challengeToken } = (await signInWith(user.email)).body;
  const malformed = await secondStep(challengeToken, "12 34");
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.details[0].field, "code");
  assert.equal(await failuresFor(user.email), 0, "refused before the code is checked");

  const tokenHash = createHash("sha256").update(challengeToken).digest("hex");
  await db.signInChallenge.update({ where: { tokenHash }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await secondStep(challengeToken, user.nextCode())).status, 401, "expired");

  const wrongPassword = await signInWith(user.email, "not the password");
  assert.equal(wrongPassword.status, 401, "a wrong password is refused as before, with no challenge");
  assert.equal(wrongPassword.body.challengeToken, undefined);
});

test("a recovery code finishes signing in once, and the owner is told how many are left", async () => {
  const user = await twoStepUser();
  const [first = "", second = ""] = user.recoveryCodes;
  const { challengeToken } = (await signInWith(user.email)).body;

  assert.equal((await secondStepWith({ challengeToken })).status, 400, "neither a code nor a recovery code");
  const both = await secondStepWith({ challengeToken, code: user.nextCode(), recoveryCode: first });
  assert.equal(both.status, 400, "both");
  assert.equal(await failuresFor(user.email), 0, "refused before anything is checked");

  const wrong = await secondStepWith({ challengeToken, recoveryCode: "aaaaa-aaaaa" });
  assert.equal(wrong.status, 400);
  assert.deepEqual(wrong.body.error.details, [{ field: "recoveryCode", message: "is wrong or used" }]);
  assert.equal(await failuresFor(user.email), 1, "a wrong one counts as a failed sign-in");

  // Typed as people type: upper case, a space for the dash.
  const done = await secondStepWith({ challengeToken, recoveryCode: ` ${first.toUpperCase().replace("-", " ")} ` });
  assert.equal(done.status, 200);
  assert.ok(signedInBody.safeParse(done.body).success);
  assert.equal(await db.recoveryCode.count({ where: { userId: user.userId } }), 9);
  const jobs = await db.$queryRaw<{ data: unknown }[]>`
    SELECT data FROM pgboss.job WHERE name = 'email.two-step' AND data->>'userId' = ${user.userId} ORDER BY created_on`;
  assert.deepEqual(jobs.map((j) => j.data), [
    { userId: user.userId, event: "on" },
    { userId: user.userId, event: "recovery-code-used" },
  ]);

  const again = (await signInWith(user.email)).body.challengeToken;
  assert.equal((await secondStepWith({ challengeToken: again, recoveryCode: first })).status, 400, "each works once");
  assert.equal((await secondStepWith({ challengeToken: again, recoveryCode: second })).status, 200, "the others still work");

  assert.ok(emailSender instanceof MemorySender);
  assert.equal((await sendTwoStepEmail(user.userId, "recovery-code-used", "job-1")).sent, true);
  const sent = emailSender.sent.filter((e) => e.to === user.email);
  assert.equal(sent.at(-1)?.subject, "A recovery code was used to sign in");
  assert.match(sent.at(-1)?.text ?? "", /you have 8 left/);
});
