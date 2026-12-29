import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashRecoveryCode } from "../src/lib/recovery-codes.js";
import { codeAt, stepAt } from "../src/lib/totp.js";
import { meBody } from "../src/schemas/me.schema.js";
import { sendTwoStepEmail } from "../src/services/account-emails.service.js";
import { call, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Two-step verification: setting it up, turning it on, new recovery codes, and turning it
// off. Signing in with it is in two-step-sign-in.test.ts.

const api = startApi();
const emails = testEmails("two-step");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const status = (accessToken: string) => call(api.base, "/v1/me/two-step", { token: accessToken });
const setUp = (accessToken: string) => call(api.base, "/v1/me/two-step/setup", { method: "POST", token: accessToken });
const enable = (accessToken: string, body: { password: string; code: string }) =>
  call(api.base, "/v1/me/two-step/enable", { token: accessToken, body });

/** Reads a base32 secret back into bytes, as an authenticator app does. */
function fromBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
}

/** The code an authenticator app with this secret shows now. */
const codeNow = (secret: string) => codeAt(fromBase32(secret), stepAt(new Date()));
const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

/** The two-step emails queued for this user, oldest first. */
async function twoStepJobs(userId: string) {
  const rows = await db.$queryRaw<{ data: unknown }[]>`
    SELECT data FROM pgboss.job WHERE name = 'email.two-step' AND data->>'userId' = ${userId} ORDER BY created_on`;
  return rows.map((r) => r.data);
}

test("two-step is off until turned on, and setup gives a secret and a QR code link", async () => {
  const user = await signedInUser(api.base, emails);
  assert.deepEqual((await status(user.accessToken)).body, { enabled: false, enabledAt: null, recoveryCodesLeft: 0 });
  const me = await call(api.base, "/v1/me", { token: user.accessToken });
  assert.equal(me.body.twoStepEnabled, false);
  assert.ok(meBody.safeParse(me.body).success);
  assert.equal((await call(api.base, "/v1/me/two-step")).status, 401);

  const first = await setUp(user.accessToken);
  assert.equal(first.status, 200);
  assert.match(first.body.secret, /^[A-Z2-7]{32}$/, "20 bytes in base32");
  assert.equal(
    first.body.otpauthUrl,
    `otpauth://totp/AI%20Recruiter:${encodeURIComponent(user.email)}?secret=${first.body.secret}&issuer=AI%20Recruiter`,
  );
  const row = await db.user.findUniqueOrThrow({ where: { id: user.userId } });
  assert.match(row.twoStepSecret ?? "", /^v1\./, "stored encrypted");
  assert.equal(row.twoStepEnabledAt, null, "not on yet");

  const second = await setUp(user.accessToken);
  assert.notEqual(second.body.secret, first.body.secret, "starting again gives a new secret");
  assert.equal((await status(user.accessToken)).body.enabled, false);
});

test("turning it on needs setup, the password and a current code, and returns 10 recovery codes once", async () => {
  const user = await signedInUser(api.base, emails);
  const notSetUp = await enable(user.accessToken, { password: TEST_PASSWORD, code: "123456" });
  assert.equal(notSetUp.status, 409);

  const { secret } = (await setUp(user.accessToken)).body;
  const wrongPassword = await enable(user.accessToken, { password: "not the password", code: codeNow(secret) });
  assert.equal(wrongPassword.status, 400);
  assert.deepEqual(wrongPassword.body.error.details, [{ field: "password", message: "is wrong" }]);

  const badCode = await enable(user.accessToken, { password: TEST_PASSWORD, code: wrongCode(codeNow(secret)) });
  assert.equal(badCode.status, 400);
  assert.deepEqual(badCode.body.error.details, [{ field: "code", message: "is wrong or expired" }]);
  const malformed = await enable(user.accessToken, { password: TEST_PASSWORD, code: "12345" });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.details[0].field, "code");

  const code = codeNow(secret);
  const on = await enable(user.accessToken, { password: TEST_PASSWORD, code: `${code.slice(0, 3)} ${code.slice(3)}` });
  assert.equal(on.status, 200);
  const codes: string[] = on.body.recoveryCodes;
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[a-hj-km-np-z2-9]{5}-[a-hj-km-np-z2-9]{5}$/);

  const stored = await db.recoveryCode.findMany({ where: { userId: user.userId } });
  assert.equal(stored.length, 10);
  for (const row of stored) {
    assert.match(row.codeHash, /^[0-9a-f]{64}$/);
    assert.ok(!codes.some((c) => row.codeHash.includes(c.replace("-", ""))), "only hashes are stored");
  }

  const now = (await status(user.accessToken)).body;
  assert.equal(now.enabled, true);
  assert.equal(now.recoveryCodesLeft, 10);
  assert.ok(Math.abs(Date.parse(now.enabledAt) - Date.now()) < 120_000);
  assert.equal((await call(api.base, "/v1/me", { token: user.accessToken })).body.twoStepEnabled, true);
  assert.deepEqual(await twoStepJobs(user.userId), [{ userId: user.userId, event: "on" }]);

  assert.equal((await enable(user.accessToken, { password: TEST_PASSWORD, code: codeNow(secret) })).status, 409, "already on");
  assert.equal((await setUp(user.accessToken)).status, 409, "setup can't replace the secret once it's on");
});

test("the email says two-step is on", async () => {
  const user = await signedInUser(api.base, emails);
  assert.equal((await sendTwoStepEmail(user.userId, "on", "job-1")).sent, true);
  const sent = outbox.sent.filter((e) => e.to === user.email);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.subject, "Two-step verification is on");
});

/** A user with two-step on. The next code is the one after the code that turned it on. */
async function twoStepUser() {
  const user = await signedInUser(api.base, emails);
  const { secret } = (await setUp(user.accessToken)).body;
  const on = await enable(user.accessToken, { password: TEST_PASSWORD, code: codeNow(secret) });
  assert.equal(on.status, 200);
  const nextCode = () => codeAt(fromBase32(secret), stepAt(new Date()) + 1);
  return { ...user, recoveryCodes: on.body.recoveryCodes as string[], nextCode };
}

test("new recovery codes need a code from the app, and replace every old one", async () => {
  const user = await twoStepUser();
  const make = (code: string) => call(api.base, "/v1/me/two-step/recovery-codes", { token: user.accessToken, body: { code } });

  const wrong = await make(wrongCode(user.nextCode()));
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.details[0].field, "code");

  const res = await make(user.nextCode());
  assert.equal(res.status, 200);
  const fresh: string[] = res.body.recoveryCodes;
  assert.equal(fresh.length, 10);
  const stored = new Set((await db.recoveryCode.findMany({ where: { userId: user.userId } })).map((r) => r.codeHash));
  assert.equal(stored.size, 10);
  for (const c of fresh) assert.ok(stored.has(hashRecoveryCode(c) ?? ""), "the new codes work");
  for (const c of user.recoveryCodes) assert.ok(!stored.has(hashRecoveryCode(c) ?? ""), "the old ones don't");
  assert.deepEqual((await twoStepJobs(user.userId)).at(-1), { userId: user.userId, event: "new-recovery-codes" });

  const plain = await signedInUser(api.base, emails);
  const off = await call(api.base, "/v1/me/two-step/recovery-codes", { token: plain.accessToken, body: { code: "123456" } });
  assert.equal(off.status, 409, "not while two-step is off");
});

test("turning it off needs the password and a code or a recovery code, and staff can't", async () => {
  const user = await twoStepUser();
  const disable = (body: Record<string, string>) => call(api.base, "/v1/me/two-step/disable", { token: user.accessToken, body });

  const wrongPassword = await disable({ password: "not the password", code: user.nextCode() });
  assert.equal(wrongPassword.status, 400);
  assert.deepEqual(wrongPassword.body.error.details, [{ field: "password", message: "is wrong" }]);
  assert.equal((await disable({ password: TEST_PASSWORD })).status, 400, "a code or a recovery code is needed");
  const wrongRecovery = await disable({ password: TEST_PASSWORD, recoveryCode: "aaaaa-aaaaa" });
  assert.deepEqual(wrongRecovery.body.error.details, [{ field: "recoveryCode", message: "is wrong or used" }]);

  // A lost phone: a recovery code will do.
  assert.equal((await disable({ password: TEST_PASSWORD, recoveryCode: user.recoveryCodes[0] ?? "" })).status, 204);
  assert.deepEqual((await status(user.accessToken)).body, { enabled: false, enabledAt: null, recoveryCodesLeft: 0 });
  const row = await db.user.findUniqueOrThrow({ where: { id: user.userId } });
  assert.equal(row.twoStepSecret, null, "the secret is gone");
  assert.equal(await db.recoveryCode.count({ where: { userId: user.userId } }), 0);
  assert.deepEqual((await twoStepJobs(user.userId)).at(-1), { userId: user.userId, event: "off" });
  const signIn = await call(api.base, "/v1/auth/sign-in", { body: { email: user.email, password: TEST_PASSWORD } });
  assert.equal(signIn.status, 200, "signing in needs only the password again");
  assert.equal((await disable({ password: TEST_PASSWORD, code: "123456" })).status, 409, "off already");

  const staff = await twoStepUser();
  await db.user.update({ where: { id: staff.userId }, data: { kind: "staff" } });
  const refused = await call(api.base, "/v1/me/two-step/disable", {
    token: staff.accessToken,
    body: { password: TEST_PASSWORD, code: staff.nextCode() },
  });
  assert.equal(refused.status, 403);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: staff.userId } })).twoStepEnabledAt !== null, true);
});

test("each two-step email says what changed", async () => {
  const user = await signedInUser(api.base, emails);
  const subjects = {
    off: "Two-step verification is off",
    "new-recovery-codes": "New recovery codes",
  } as const;
  for (const [event, subject] of Object.entries(subjects)) {
    assert.equal((await sendTwoStepEmail(user.userId, event as keyof typeof subjects, `job-${event}`)).sent, true);
    assert.equal(outbox.sent.filter((e) => e.to === user.email).at(-1)?.subject, subject);
  }
});
