import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { gunzipSync } from "node:zlib";

/**
 * A stand-in for Sentry's ingest server on this machine. Point SENTRY_DSN at `dsn` and it
 * keeps every envelope (`raw`) and every error event (`events`) it receives. Call `close()`.
 */
export async function fakeSentry() {
  const raw: string[] = [];
  const events: Record<string, any>[] = [];
  const server: Server = createServer((req, res) => {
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };

  /** Waits for the first event to arrive. */
  async function nextEvent(timeoutMs = 20_000) {
    const until = Date.now() + timeoutMs;
    while (events.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.ok(events.length > 0, "Sentry received no event");
    return events[0]!;
  }
  const close = () => new Promise((resolve) => server.close(resolve));
  return { dsn: `http://publickey@127.0.0.1:${port}/1`, raw, events, nextEvent, close };
}

/** A port nothing is listening on right now. */
export async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}
