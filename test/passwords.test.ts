import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

// The rules for new passwords: not one seen in a data breach (Have I Been Pwned, replaced
// here by a server on this machine) and not containing the email's name.

/** A stand-in for Have I Been Pwned's range API. */
const fake = {
  /** Every request: its path and headers. */
  received: [] as { path: string; headers: IncomingHttpHeaders }[],
  /** The breached hashes it knows, as full uppercase SHA-1s, with their counts. */
  breached: new Map<string, number>(),
  /** Set to answer every request with this status instead. */
  status: 200,
  /** Set to wait this long before answering. */
  delayMs: 0,
};
const server = createServer((req, res) => {
  fake.received.push({ path: req.url ?? "", headers: req.headers });
  const prefix = /^\/range\/([0-9A-F]{5})$/.exec(req.url ?? "")?.[1] ?? "";
  const lines = [...fake.breached]
    .filter(([hash]) => hash.startsWith(prefix))
    .map(([hash, count]) => `${hash.slice(5)}:${count}`);
  // Padding, like the real service adds.
  lines.push("0000000000000000000000000000000000A:0", "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0");
  setTimeout(() => {
    if (res.destroyed) return;
    res.writeHead(fake.status, { "Content-Type": "text/plain" }).end(fake.status === 200 ? lines.join("\r\n") : "");
  }, fake.delayMs);
});
await new Promise<void>((resolve) => server.listen(0, resolve));
const fakeUrl = `http://localhost:${(server.address() as AddressInfo).port}`;

// The app reads its settings when first imported, so these come first.
process.env.BREACH_CHECK = "on";
process.env.PWNED_PASSWORDS_URL = fakeUrl;
const { db } = await import("../src/lib/db.js");
const { pwnedPasswords } = await import("../src/lib/breach-check.js");
const { checkNewPassword } = await import("../src/services/passwords.service.js");
const { errorBody } = await import("../src/schemas/common.schema.js");
const { call, startApi, testEmails } = await import("./api.js");

const api = startApi();
const emails = testEmails("passwords");

after(async () => {
  await api.close();
  server.closeAllConnections();
  server.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const sha1 = (s: string) => createHash("sha1").update(s, "utf8").digest("hex").toUpperCase();
const reset = () => {
  fake.received.length = 0;
  fake.breached.clear();
  fake.status = 200;
  fake.delayMs = 0;
};
const signUp = (email: string, password: string) =>
  call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password } });

test("the breach check sends only the first 5 characters of the hash, and finds a breached password", async () => {
  reset();
  const password = "breached password one";
  fake.breached.set(sha1(password), 1234);

  assert.equal(await pwnedPasswords(fakeUrl).isBreached(password), true);
  assert.equal(await pwnedPasswords(fakeUrl).isBreached("never breached password"), false);

  const [first] = fake.received;
  assert.equal(first?.path, `/range/${sha1(password).slice(0, 5)}`);
  assert.equal(first?.headers["add-padding"], "true");
  for (const { path } of fake.received) {
    assert.ok(!path.includes(sha1(password).slice(5)), "the rest of the hash stays here");
  }
});

test("padding entries don't count, and an outage or a slow answer gives null rather than a verdict", async () => {
  reset();
  const password = "padded password two";
  fake.breached.set(sha1(password), 0);
  assert.equal(await pwnedPasswords(fakeUrl).isBreached(password), false, "count 0 is padding");

  fake.status = 503;
  assert.equal(await pwnedPasswords(fakeUrl).isBreached(password), null);

  fake.status = 200;
  fake.delayMs = 1_000;
  assert.equal(await pwnedPasswords(fakeUrl, 200).isBreached(password), null, "gives up after the timeout");

  assert.equal(await pwnedPasswords("http://127.0.0.1:1").isBreached(password), null, "unreachable");
});

test("sign-up refuses a breached password on the password field, the same way whether or not the address has an account", async () => {
  reset();
  const breached = "breached password three";
  fake.breached.set(sha1(breached), 52);

  const email = emails.next();
  const refused = await signUp(email, breached);
  assert.equal(refused.status, 400);
  assert.ok(errorBody.safeParse(refused.body).success, "matches the API docs");
  assert.equal(refused.body.error.code, "VALIDATION_FAILED");
  assert.equal(refused.body.error.details.length, 1);
  assert.equal(refused.body.error.details[0].field, "password");
  assert.match(refused.body.error.details[0].message, /data breach/);
  assert.equal(await db.user.count({ where: { email } }), 0, "no account was made");

  // An address with an account gets the same answer, so the refusal reveals nothing.
  assert.equal((await signUp(email, "fine password three")).status, 202);
  const again = await signUp(email, breached);
  assert.equal(again.status, 400);
  assert.deepEqual(again.body.error.details, refused.body.error.details);
});

test("a password containing the email's name is refused, in any case; a name under 4 characters doesn't count", async () => {
  reset();
  const email = emails.next();
  const name = email.split("@")[0] ?? "";

  const refused = await signUp(email, `My ${name.toUpperCase()} pass`);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.details[0].field, "password");
  assert.match(refused.body.error.details[0].message, /email address/);
  assert.equal(await db.user.count({ where: { email } }), 0);

  // The rule is checked before the breach check: nothing was sent.
  assert.equal(fake.received.length, 0);

  await checkNewPassword("ada is a fine password", "ada@test.example");
  await assert.rejects(checkNewPassword("I am adaobi, hello", "adaobi@test.example", "newPassword"), (err: any) => {
    assert.deepEqual(err.details, [{ field: "newPassword", message: "must not contain the first part of your email address" }]);
    return true;
  });
});

test("if Have I Been Pwned can't be reached, sign-up still works", async () => {
  reset();
  fake.status = 503;
  const email = emails.next();

  assert.equal((await signUp(email, "unchecked password four")).status, 202);
  assert.equal(fake.received.length, 1, "it did try");
  assert.equal(await db.user.count({ where: { email } }), 1);
});
