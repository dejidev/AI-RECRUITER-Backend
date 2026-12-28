import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { scrubEvent } from "../src/lib/sentry.js";

// "The app runs with or without Sentry." Starts the real server as its own process, loaded
// the way `npm start` loads it, and points it at a fake Sentry server on this machine. The
// database address has nothing on it, so GET /health fails with a 500: an unexpected error.

const children: ChildProcess[] = [];
const servers: Server[] = [];
after(() => {
  for (const child of children) child.kill();
  for (const server of servers) server.close();
});

/** A stand-in for Sentry's ingest server that keeps every event it receives. */
async function fakeSentry() {
  const raw: string[] = [];
  const events: Record<string, any>[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body = Buffer.concat(chunks);
      if (req.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      const text = body.toString("utf8");
      raw.push(text);
      // An envelope: a header line, then pairs of item header and item lines.
      const lines = text.split("\n");
      for (let i = 1; i < lines.length - 1; i++) {
        if (lines[i]!.includes('"type":"event"')) events.push(JSON.parse(lines[i + 1]!));
      }
      res.writeHead(200).end("{}");
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };

  async function nextEvent(timeoutMs = 20_000) {
    const until = Date.now() + timeoutMs;
    while (events.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.ok(events.length > 0, "Sentry received no event");
    return events[0]!;
  }
  return { dsn: `http://publickey@127.0.0.1:${port}/1`, raw, events, nextEvent };
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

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
