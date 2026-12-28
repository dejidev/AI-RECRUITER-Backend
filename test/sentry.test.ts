import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { after, test } from "node:test";
import { scrubEvent } from "../src/lib/sentry.js";
import { fakeSentry, freePort } from "./fake-sentry.js";

// "The app runs with or without Sentry." Starts the real server as its own process, loaded
// the way `npm start` loads it, and points it at a fake Sentry server on this machine. The
// database address has nothing on it, so GET /health fails with a 500: an unexpected error.

const children: ChildProcess[] = [];
const sentries: Awaited<ReturnType<typeof fakeSentry>>[] = [];
after(async () => {
  for (const child of children) child.kill();
  for (const sentry of sentries) await sentry.close();
});

/** Starts src/server.ts the way `npm start` starts the build: instrument first. */
async function startApp(env: Record<string, string | undefined>) {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "--import", "./src/instrument.ts", "src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:1/nothing_here_test",
      LOG_LEVEL: "silent",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let output = "";
  child.stdout!.on("data", (d) => (output += d));
  child.stderr!.on("data", (d) => (output += d));

  const url = `http://127.0.0.1:${port}`;
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      await fetch(`${url}/v1/openapi.json`);
      return { url, output: () => output };
    } catch {
      assert.ok(child.exitCode === null, `the server stopped:\n${output}`);
      assert.ok(Date.now() < until, `the server didn't start:\n${output}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

test("with SENTRY_DSN, an unexpected error reaches Sentry with its request id and no secrets", async () => {
  const sentry = await fakeSentry();
  sentries.push(sentry);
  const app = await startApp({ SENTRY_DSN: sentry.dsn, SENTRY_ENVIRONMENT: "test" });

  const notFound = await fetch(`${app.url}/v1/no-such-page`);
  assert.equal(notFound.status, 404, "a client error, which isn't reported");

  // Ordinary names on purpose: Sentry always filters names that look sensitive (such as
  // Authorization or token) by itself, so only these show whether our settings work.
  const res = await fetch(`${app.url}/health?email=query-secret`, {
    headers: { "X-Candidate-Email": "header-secret@example.com", Cookie: "theme=cookie-secret" },
  });
  assert.equal(res.status, 500);
  const requestId = res.headers.get("x-request-id");

  const event = await sentry.nextEvent();
  assert.equal(event.tags?.request_id, requestId);
  assert.equal(event.environment, "test");
  assert.ok(event.exception?.values?.length > 0, "the error and its stack are sent");

  await new Promise((r) => setTimeout(r, 1_000));
  assert.equal(sentry.events.length, 1, "only the 500 is reported, not the 404");
  const everything = sentry.raw.join("\n");
  for (const secret of ["query-secret", "header-secret", "cookie-secret"]) {
    assert.ok(!everything.includes(secret), `${secret} was sent to Sentry`);
  }
});

test("without SENTRY_DSN, the app runs the same and errors are still answered", async () => {
  const app = await startApp({ SENTRY_DSN: undefined });
  const res = await fetch(`${app.url}/health`);
  assert.equal(res.status, 500);
  const body = (await res.json()) as { error: { code: string; requestId: string } };
  assert.equal(body.error.code, "INTERNAL_ERROR");
  assert.equal(body.error.requestId, res.headers.get("x-request-id"));
});

test("reports lose headers, cookies, bodies, query strings and the user's address", () => {
  const event = scrubEvent({
    request: {
      url: "https://api.example.com/v1/jobs?token=abc",
      method: "POST",
      headers: { authorization: "Bearer x" },
      cookies: { session: "y" },
      data: { password: "z" },
      query_string: "token=abc",
    },
    user: { ip_address: "203.0.113.9" },
  });
  assert.deepEqual(event.request, { url: "https://api.example.com/v1/jobs", method: "POST" });
  assert.equal(event.user, undefined);
});
