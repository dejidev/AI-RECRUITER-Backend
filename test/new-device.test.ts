import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { sendNewSignInEmail } from "../src/services/account-emails.service.js";
import { call, refreshCookie, type Reply, TEST_PASSWORD, startApi, testEmails } from "./api.js";

// The email for a sign-in from a new device, and the device cookie that tells devices apart.

const api = startApi();
const emails = testEmails("new-device");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const CHROME_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function signUp() {
  const email = emails.next();
  const res = await call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password: TEST_PASSWORD } });
  assert.equal(res.status, 202);
  return email;
}

/** Signs in, sending the device cookie if given, from Chrome on Windows. */
async function signIn(email: string, deviceCookie?: string) {
  const headers: Record<string, string> = { "User-Agent": CHROME_WINDOWS };
  if (deviceCookie) headers.Cookie = `device_id=${deviceCookie}`;
  const res = await call(api.base, "/v1/auth/sign-in", { body: { email, password: TEST_PASSWORD }, headers });
  assert.equal(res.status, 200);
  return res;
}

/** The device cookie a response set: its value and the rest of the header. */
function deviceCookieOf(res: Reply) {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith("device_id="));
  assert.ok(raw, "sets the device cookie");
  return { value: raw.slice("device_id=".length).split(";")[0] ?? "", raw };
}

/** The new-sign-in emails queued for this user. */
const newSignInJobs = (userId: string) => db.$queryRaw<{ data: { userId: string; sessionId: string; at: string } }[]>`
  SELECT data FROM pgboss.job WHERE name = 'email.new-sign-in' AND data->>'userId' = ${userId} ORDER BY created_on`;

test("the first device isn't announced, nor the same browser again, but a new one is", async () => {
  const email = await signUp();

  const first = await signIn(email);
  const firstCookie = deviceCookieOf(first);
  const userId = first.body.user.id as string;
  assert.match(firstCookie.value, /^[\w-]{43}$/);
  assert.match(firstCookie.raw, /Path=\/v1\/auth\/sign-in/);
  assert.match(firstCookie.raw, /HttpOnly/);
  assert.match(firstCookie.raw, /SameSite=Strict/);
  assert.match(firstCookie.raw, /Max-Age=31536000/, "kept for a year");
  assert.equal((await newSignInJobs(userId)).length, 0, "signing in after sign-up sends nothing");

  const again = await signIn(email, firstCookie.value);
  assert.equal(deviceCookieOf(again).value, firstCookie.value, "the same browser keeps its cookie");
  assert.equal((await newSignInJobs(userId)).length, 0);

  const elsewhere = await signIn(email); // another browser: no cookie
  const otherCookie = deviceCookieOf(elsewhere).value;
  assert.notEqual(otherCookie, firstCookie.value);
  const [job, ...more] = await newSignInJobs(userId);
  assert.equal(more.length, 0);
  const sessionId = refreshCookie(elsewhere)?.value.split(".")[0];
  assert.deepEqual(Object.keys(job?.data ?? {}).sort(), ["at", "sessionId", "userId"], "only ids and the time");
  assert.equal(job?.data.sessionId, sessionId, "names the new session");

  await signIn(email, otherCookie);
  assert.equal((await newSignInJobs(userId)).length, 1, "known from now on");

  const stored = await db.knownDevice.findMany({ where: { userId } });
  assert.deepEqual(
    stored.map((d) => d.deviceHash).sort(),
    [hashLinkToken(firstCookie.value), hashLinkToken(otherCookie)].sort(),
    "only the cookies' hashes are stored",
  );
});

test("a malformed device cookie, or one from another account, counts as a new device", async () => {
  const email = await signUp();
  const userId = (await signIn(email)).body.user.id as string;

  const junk = await signIn(email, "junk");
  assert.match(deviceCookieOf(junk).value, /^[\w-]{43}$/, "replaced with a real one");
  assert.equal((await newSignInJobs(userId)).length, 1);

  const someoneElse = await signUp();
  const theirCookie = deviceCookieOf(await signIn(someoneElse)).value;
  await signIn(email, theirCookie);
  assert.equal((await newSignInJobs(userId)).length, 2, "a browser is known to each account separately");
});

test("the email names the device, the IP address and the time in West Africa Time", async () => {
  const email = await signUp();
  const res = await signIn(email);
  const userId = res.body.user.id as string;
  const session = await db.session.findFirstOrThrow({ where: { userId } });

  assert.equal((await sendNewSignInEmail(userId, session.id, "2026-12-29T06:15:00.000Z", "job-1")).sent, true);
  const sent = outbox.sent.find((e) => e.to === email && e.subject === "New sign-in to your account");
  assert.ok(sent);
  assert.match(sent.text, /Chrome on Windows/);
  assert.ok(sent.text.includes(`IP address ${session.ipAddress}`));
  assert.match(sent.text, /29 December 2026 at 07:15 \(West Africa Time\)/);
  assert.match(sent.text, /\/forgot-password/);
  assert.equal(sent.idempotencyKey, "new-sign-in/job-1", "a retried job doesn't send it twice");

  // Signed out again by the time the email goes: it still goes, without the details.
  await db.session.deleteMany({ where: { userId } });
  assert.equal((await sendNewSignInEmail(userId, session.id, "2026-12-29T06:15:00.000Z", "job-2")).sent, true);
  assert.match(outbox.sent.at(-1)?.text ?? "", /Unknown device, IP address unknown/);

  assert.deepEqual(await sendNewSignInEmail(randomUUID(), session.id, "2026-12-29T06:15:00.000Z", "job-3"), {
    sent: false,
    reason: "the account was deleted",
  });
});
