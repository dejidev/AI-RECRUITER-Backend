import assert from "node:assert/strict";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test } from "node:test";

// The sign-in lockout: failed sign-ins counted per email and per IP address. The per-IP
// count follows RATE_LIMIT, which the other tests turn off, and each test here sends its
// own address through a trusted proxy header. The app reads both settings when first
// imported, so they come first.
process.env.RATE_LIMIT = "on";
process.env.TRUST_PROXY = "1";
const { db } = await import("../src/lib/db.js");
const { emailSender, MemorySender } = await import("../src/lib/email.js");
const { hashPassword } = await import("../src/lib/password.js");
const { errorBody } = await import("../src/schemas/common.schema.js");
const { sendAccountLockedEmail } = await import("../src/services/account-emails.service.js");
const { createEmailToken } = await import("../src/services/email-tokens.service.js");
const { EMAIL_LIMITS, IP_LIMITS, waitFor } = await import("../src/services/sign-in-throttle.service.js");
const { call, startApi, TEST_PASSWORD, testEmails } = await import("./api.js");

const api = startApi();
const emails = testEmails("throttle");
const ips: string[] = [];
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

/** The table keeps a hash of the address, never the address. */
const emailKey = (email: string) => `email:${createHash("sha256").update(email).digest("hex")}`;

after(async () => {
  await api.close();
  const keys = [...emails.all.map(emailKey), ...ips.map((ip) => `ip:${ip}`)];
  await db.signInThrottle.deleteMany({ where: { key: { in: keys } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

/** A new address for each test, from 198.18.0.0/15, a range kept for testing. */
function newIp() {
  const ip = `198.18.${randomInt(256)}.${randomInt(1, 255)}`;
  ips.push(ip);
  return ip;
}

async function newUser() {
  const email = emails.next();
  const user = await db.user.create({ data: { email, name: "Ada Obi", passwordHash: await hashPassword(TEST_PASSWORD) } });
  return { email, userId: user.id, user };
}

const WRONG = "not the password at all";
const signIn = (email: string, password: string, ip: string) =>
  call(api.base, "/v1/auth/sign-in", { body: { email, password }, headers: { "X-Forwarded-For": ip } });
const countOf = (key: string) => db.signInThrottle.findUnique({ where: { key } });

/** Sets a count as if its failures had happened: the real waits are too long to sit through. */
async function setCount(key: string, failures: number, lastFailureSecondsAgo: number, lockedForSeconds?: number) {
  const data = {
    failures,
    lastFailureAt: new Date(Date.now() - lastFailureSecondsAgo * 1000),
    lockedUntil: lockedForSeconds === undefined ? null : new Date(Date.now() + lockedForSeconds * 1000),
  };
  await db.signInThrottle.upsert({ where: { key }, create: { key, ...data }, update: data });
}

test("waits grow 1, 2, 4... seconds after the free failures, up to a minute; old counts don't count", () => {
  const now = Date.now();
  const wait = (failures: number, limits = EMAIL_LIMITS, secondsAgo = 0, lockedUntil: Date | null = null) =>
    waitFor({ failures, lastFailureAt: new Date(now - secondsAgo * 1000), lockedUntil }, limits, now).seconds;

  assert.deepEqual([4, 5, 6, 7, 8, 9].map((f) => wait(f)), [0, 1, 2, 4, 8, 16], "an email: 5 free");
  assert.deepEqual([19, 20, 21, 25, 26, 45].map((f) => wait(f, IP_LIMITS)), [0, 1, 2, 32, 60, 60], "an IP address: 20 free");
  assert.equal(wait(7, EMAIL_LIMITS, 3), 1, "time already waited counts");
  assert.equal(wait(7, EMAIL_LIMITS, 4), 0);
  assert.equal(wait(9, EMAIL_LIMITS, 15 * 60), 0, "15 minutes without a failure: the count starts again");

  const locked = waitFor({ failures: 10, lastFailureAt: new Date(now), lockedUntil: new Date(now + 900_000) }, EMAIL_LIMITS, now);
  assert.deepEqual(locked, { seconds: 900, locked: true });
});

test("five wrong passwords at once are all counted; then even the right password must wait", async () => {
  const { email } = await newUser();
  const ip = newIp();

  const failures = await Promise.all(Array.from({ length: 5 }, () => signIn(email, WRONG, ip)));
  assert.deepEqual(failures.map((r) => r.status), [401, 401, 401, 401, 401]);
  assert.equal((await countOf(emailKey(email)))?.failures, 5);
  assert.equal((await countOf(`ip:${ip}`))?.failures, 5);

  await setCount(emailKey(email), 9, 0); // the next try must wait 16 seconds
  const refused = await signIn(email, TEST_PASSWORD, ip);
  assert.equal(refused.status, 429);
  assert.ok(errorBody.safeParse(refused.body).success, "matches the API docs");
  assert.equal(refused.body.error.code, "RATE_LIMITED");
  assert.match(refused.body.error.message, /wait \d+ seconds/);
  const retryAfter = Number(refused.headers.get("retry-after"));
  assert.ok(retryAfter >= 1 && retryAfter <= 16, `Retry-After ${retryAfter}`);

  await setCount(emailKey(email), 9, 17);
  assert.equal((await signIn(email, TEST_PASSWORD, ip)).status, 200, "after the wait, the right password works");
  assert.equal(await countOf(emailKey(email)), null, "and the email's count starts again");
  assert.equal((await countOf(`ip:${ip}`))?.failures, 5, "but not the IP address's");
});

test("the tenth failure locks the email for 15 minutes from any address, and its owner is emailed", async () => {
  const { email, userId } = await newUser();
  await setCount(emailKey(email), 9, 17); // its 16-second wait is over

  assert.equal((await signIn(email, WRONG, newIp())).status, 401);
  const count = await countOf(emailKey(email));
  assert.equal(count?.failures, 10);
  assert.ok(count?.lockedUntil && Math.abs(count.lockedUntil.getTime() - (Date.now() + 15 * 60_000)) < 60_000);

  const refused = await signIn(email, TEST_PASSWORD, newIp());
  assert.equal(refused.status, 429, "even the right password, from another address");
  assert.match(refused.body.error.message, /paused for 15 minutes/);
  assert.ok(Number(refused.headers.get("retry-after")) > 14 * 60);

  // Queued after the answer, so wait for it.
  const lockJobs = () => db.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job WHERE name = 'email.account-locked' AND data->>'userId' = ${userId}`;
  const deadline = Date.now() + 30_000; // the first job of a process also starts the queue
  while (Date.now() < deadline && (await lockJobs()).length === 0) await sleep(250);
  assert.deepEqual(await lockJobs(), [{ name: "email.account-locked", data: { userId } }]);

  await setCount(emailKey(email), 10, 15 * 60, -1); // the lock is over
  assert.equal((await signIn(email, TEST_PASSWORD, newIp())).status, 200);
});

test("unknown emails are counted and locked the same way, so a lock reveals nothing", async () => {
  const email = `nobody-${randomUUID()}@test.example`;
  emails.all.push(email); // so its count is deleted after
  await setCount(emailKey(email), 9, 17);

  assert.equal((await signIn(email, WRONG, newIp())).status, 401);
  const refused = await signIn(email, WRONG, newIp());
  assert.equal(refused.status, 429);
  assert.match(refused.body.error.message, /paused for 15 minutes/);
});

test("an IP address is locked at its 50th failure, whichever emails it tried", async () => {
  const ip = newIp();
  await setCount(`ip:${ip}`, 49, 61); // its one-minute wait is over

  assert.equal((await signIn(emails.next(), WRONG, ip)).status, 401);
  const count = await countOf(`ip:${ip}`);
  assert.equal(count?.failures, 50);
  assert.ok(count?.lockedUntil);

  const { email } = await newUser();
  assert.equal((await signIn(email, TEST_PASSWORD, ip)).status, 429, "even another account's right password");
  assert.equal((await signIn(email, TEST_PASSWORD, newIp())).status, 200, "from another address it works");
});

test("a count starts again after 15 minutes without a failure", async () => {
  const { email } = await newUser();
  await setCount(emailKey(email), 9, 15 * 60 + 5);

  assert.equal((await signIn(email, WRONG, newIp())).status, 401);
  const count = await countOf(emailKey(email));
  assert.equal(count?.failures, 1);
  assert.equal(count?.lockedUntil, null);
});

test("setting a new password with a reset link ends the lock", async () => {
  const { email, user } = await newUser();
  await setCount(emailKey(email), 10, 0, 15 * 60);
  const token = await createEmailToken(user, "reset_password", 1);

  const reset = await call(api.base, "/v1/auth/reset-password", { body: { token, password: "a brand new password" } });
  assert.equal(reset.status, 204);
  assert.equal(await countOf(emailKey(email)), null);
  assert.equal((await signIn(email, "a brand new password", newIp())).status, 200);
});

test("the owner of a locked account is told what happened and what to do", async () => {
  const { email, userId } = await newUser();

  assert.equal((await sendAccountLockedEmail(userId, "job-9")).sent, true);
  const sent = outbox.sent.find((e) => e.to === email);
  assert.match(sent?.subject ?? "", /paused for 15 minutes/);
  assert.match(sent?.text ?? "", /wrong 10 times/);
  assert.match(sent?.text ?? "", /\/forgot-password/);
  assert.equal(sent?.idempotencyKey, "account-locked/job-9", "a retried job doesn't send it twice");

  assert.deepEqual(await sendAccountLockedEmail(randomUUID(), "job-10"), { sent: false, reason: "the account was deleted" });
});
