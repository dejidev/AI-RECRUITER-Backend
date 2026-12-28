import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { logSender, MemorySender, resendSender } from "../src/lib/email.js";
import { fakeResend } from "./fake-resend.js";

// The email senders. Resend is replaced by a local server that answers like it does.

const resend = await fakeResend();
after(() => resend.close());

const sender = resendSender({ from: "AI Recruiter <hello@test.example>", apiKey: "re_test_key", baseUrl: resend.baseUrl });
const email = { to: "ada@test.example", subject: "Hello", text: "Hi Ada", html: "<p>Hi Ada</p>" };

test("the Resend sender posts the email with the key, and returns Resend's id", async () => {
  resend.reply = { status: 200, body: { id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c" } };
  const result = await sender.send(email, { idempotencyKey: "job-123" });
  assert.deepEqual(result, { id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c" });

  const req = resend.received.at(-1);
  assert.ok(req);
  assert.equal(req.method, "POST");
  assert.equal(req.path, "/emails");
  assert.equal(req.headers.authorization, "Bearer re_test_key");
  assert.equal(req.headers["idempotency-key"], "job-123");
  assert.deepEqual(req.body, {
    from: "AI Recruiter <hello@test.example>",
    to: ["ada@test.example"],
    subject: "Hello",
    text: "Hi Ada",
    html: "<p>Hi Ada</p>",
  });
});

test("an email Resend refuses throws with the status and error name, never the address", async () => {
  resend.reply = {
    status: 422,
    body: { statusCode: 422, name: "validation_error", message: "Invalid `to` field: ada@test.example" },
  };
  await assert.rejects(sender.send(email), (err: Error) => {
    assert.equal(err.message, "Resend refused the email: 422 validation_error");
    assert.ok(!err.message.includes("ada@test.example"));
    return true;
  });

  resend.reply = { status: 500, body: "not json" };
  await assert.rejects(sender.send(email), { message: "Resend refused the email: 500 unknown_error" });
  resend.reply = { status: 429, body: { name: "rate_limit_exceeded\nfake log line" } };
  await assert.rejects(sender.send(email), { message: "Resend refused the email: 429 unknown_error" });
  resend.reply = { status: 200, body: {} };
  await assert.rejects(sender.send(email), { message: "Resend accepted the email but sent back no id" });
  resend.reply = null;
});

test("the memory sender keeps what it sends, for tests", async () => {
  const memory = new MemorySender("AI Recruiter <noreply@example.com>");
  const { id } = await memory.send(email, { idempotencyKey: "k" });
  assert.deepEqual(memory.sent, [{ ...email, id, from: "AI Recruiter <noreply@example.com>", idempotencyKey: "k" }]);
});

test("the log sender writes the email, text included, instead of sending it", async () => {
  const lines: { obj: unknown; msg: string }[] = [];
  const log = { info: (obj: unknown, msg: string) => void lines.push({ obj, msg }) };
  const before = resend.received.length;
  const { id } = await logSender("AI Recruiter <noreply@example.com>", log as never).send(email);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0]?.obj, {
    email: { id, from: "AI Recruiter <noreply@example.com>", to: "ada@test.example", subject: "Hello" },
  });
  assert.match(lines[0]?.msg ?? "", /Hi Ada/);
  assert.equal(resend.received.length, before, "nothing reached Resend");
});

test("EMAIL_DRIVER=resend without a key and a sender stops the app at startup", () => {
  const start = (extra: Record<string, string | undefined>) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", 'await import("./src/env.ts")'], {
      env: { ...process.env, EMAIL_DRIVER: "resend", EMAIL_FROM: undefined, RESEND_API_KEY: undefined, ...extra },
      encoding: "utf8",
    });

  const missing = start({});
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /required when EMAIL_DRIVER=resend\s+→ at EMAIL_FROM/);
  assert.match(missing.stderr, /required when EMAIL_DRIVER=resend\s+→ at RESEND_API_KEY/);

  assert.equal(start({ EMAIL_FROM: "AI Recruiter <hello@test.example>", RESEND_API_KEY: "re_x" }).status, 0);
  assert.equal(start({ EMAIL_DRIVER: "carrier-pigeon" }).status, 1);
});
