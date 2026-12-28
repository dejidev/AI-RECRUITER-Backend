import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

// CAPTCHA on sign-up, with Cloudflare Turnstile replaced by a server on this machine.

const SECRET = "turnstile-test-secret";

/** A stand-in for Turnstile's siteverify endpoint. */
const fake = {
  /** Every form it was sent. */
  received: [] as URLSearchParams[],
  /** The tokens it calls genuine. */
  genuine: new Set<string>(),
  /** Set to answer every request with this status, and no JSON. */
  status: 200,
  /** Set to refuse every token with these error codes. */
  errorCodes: null as string[] | null,
};
const server = createServer((req, res) => {
  let text = "";
  req.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
  req.on("end", () => {
    const form = new URLSearchParams(text);
    fake.received.push(form);
    if (fake.status !== 200) return void res.writeHead(fake.status).end("Bad gateway");
    let codes: string[] = [];
    if (form.get("secret") !== SECRET) codes = ["invalid-input-secret"];
    else if (!fake.genuine.has(form.get("response") ?? "")) codes = ["invalid-input-response"];
    if (fake.errorCodes) codes = fake.errorCodes;
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ success: codes.length === 0, "error-codes": codes }));
  });
});
await new Promise<void>((resolve) => server.listen(0, resolve));
const verifyUrl = `http://localhost:${(server.address() as AddressInfo).port}/siteverify`;

// The app reads its settings when first imported, so these come first.
process.env.CAPTCHA_DRIVER = "turnstile";
process.env.TURNSTILE_SECRET_KEY = SECRET;
process.env.TURNSTILE_VERIFY_URL = verifyUrl;
const { db } = await import("../src/lib/db.js");
const { turnstile } = await import("../src/lib/captcha.js");
const { errorBody } = await import("../src/schemas/common.schema.js");
const { call, startApi, testEmails } = await import("./api.js");

const api = startApi();
const emails = testEmails("captcha");

after(async () => {
  await api.close();
  server.closeAllConnections();
  server.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const reset = () => {
  fake.received.length = 0;
  fake.genuine.clear();
  fake.status = 200;
  fake.errorCodes = null;
};
const signUp = (email: string, captchaToken?: string, password = "fine password here") =>
  call(api.base, "/v1/auth/sign-up", { body: { name: "Ada Obi", email, password, captchaToken } });

test("the Turnstile check sends the secret, the token and the person's IP, and reads Cloudflare's answer", async () => {
  reset();
  fake.genuine.add("genuine-token");
  const checker = turnstile({ secretKey: SECRET, verifyUrl });

  assert.equal(await checker.check("genuine-token", "203.0.113.7"), "passed");
  const form = fake.received[0];
  assert.equal(form?.get("secret"), SECRET);
  assert.equal(form?.get("response"), "genuine-token");
  assert.equal(form?.get("remoteip"), "203.0.113.7");

  assert.equal(await checker.check("made-up-token", undefined), "failed");

  // Faults that aren't the person's: a wrong secret, Cloudflare's own error, an outage.
  assert.equal(await turnstile({ secretKey: "wrong", verifyUrl }).check("genuine-token", undefined), "unavailable");
  fake.errorCodes = ["internal-error"];
  assert.equal(await checker.check("other-token", undefined), "unavailable");
  fake.errorCodes = null;
  fake.status = 502;
  assert.equal(await checker.check("genuine-token", undefined), "unavailable");
  assert.equal(await turnstile({ secretKey: SECRET, verifyUrl: "http://127.0.0.1:1/" }).check("x", undefined), "unavailable");
});

test("sign-up needs a genuine CAPTCHA token, checked before anything else", async () => {
  reset();
  fake.genuine.add("good-sign-up-token");
  const email = emails.next();

  const missing = await signUp(email);
  assert.equal(missing.status, 400);
  assert.ok(errorBody.safeParse(missing.body).success, "matches the API docs");
  assert.equal(missing.body.error.code, "CAPTCHA_FAILED");
  assert.deepEqual(missing.body.error.details, [{ field: "captchaToken", message: "is required" }]);
  assert.equal(fake.received.length, 0, "Cloudflare isn't asked about nothing");

  // Refused for the CAPTCHA, even though the password breaks a rule too.
  const name = email.split("@")[0] ?? "";
  const forged = await signUp(email, "made-up-token", `${name} password`);
  assert.equal(forged.status, 400);
  assert.equal(forged.body.error.code, "CAPTCHA_FAILED");
  assert.equal(await db.user.count({ where: { email } }), 0, "no account was made");

  const ok = await signUp(email, "good-sign-up-token");
  assert.equal(ok.status, 202);
  assert.equal(await db.user.count({ where: { email } }), 1);
  assert.ok(fake.received.at(-1)?.get("remoteip"), "the person's IP address went with it");
});

test("if Turnstile can't be reached, sign-up is refused with a 503", async () => {
  reset();
  fake.status = 502;
  const email = emails.next();

  const res = await signUp(email, "any-token");
  assert.equal(res.status, 503);
  assert.ok(errorBody.safeParse(res.body).success);
  assert.equal(res.body.error.code, "SERVICE_UNAVAILABLE");
  assert.equal(await db.user.count({ where: { email } }), 0);
});

test("forgot-password needs a genuine CAPTCHA token too", async () => {
  reset();
  fake.genuine.add("good-forgot-token");
  const forgot = (captchaToken?: string) =>
    call(api.base, "/v1/auth/forgot-password", { body: { email: emails.next(), captchaToken } });

  for (const token of [undefined, "made-up-token"]) {
    const refused = await forgot(token);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error.code, "CAPTCHA_FAILED");
  }
  assert.equal((await forgot("good-forgot-token")).status, 202);
});

test("CAPTCHA_DRIVER is required, and turnstile needs its secret key, or the app stops at startup", () => {
  const start = (settings: Record<string, string | undefined>) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", 'await import("./src/env.ts")'], {
      env: { ...process.env, ...settings },
      encoding: "utf8",
    });

  const noKey = start({ CAPTCHA_DRIVER: "turnstile", TURNSTILE_SECRET_KEY: undefined });
  assert.equal(noKey.status, 1);
  assert.match(noKey.stderr, /required when CAPTCHA_DRIVER=turnstile\s+→ at TURNSTILE_SECRET_KEY/);

  assert.equal(start({ CAPTCHA_DRIVER: undefined }).status, 1);
  assert.equal(start({ CAPTCHA_DRIVER: "on" }).status, 1);
  assert.equal(start({ CAPTCHA_DRIVER: "turnstile", TURNSTILE_SECRET_KEY: "0x4AAA" }).status, 0);
  assert.equal(start({ CAPTCHA_DRIVER: "off", TURNSTILE_SECRET_KEY: undefined }).status, 0);
});
