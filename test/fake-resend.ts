import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";

export interface ReceivedEmail {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: { from: string; to: string[]; subject: string; text: string; html: string };
}

/**
 * A stand-in for Resend's API on this machine. Point RESEND_BASE_URL at `baseUrl`: it keeps
 * every request (`received`) and accepts it like Resend does, unless `reply` is set to
 * answer otherwise. Call `close()`.
 */
export async function fakeResend() {
  const received: ReceivedEmail[] = [];
  const fake = {
    received,
    /** How to answer the next requests: a status and a JSON body. */
    reply: null as null | { status: number; body: unknown },
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      received.push({ method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: JSON.parse(text || "null") });
      const { status, body } = fake.reply ?? { status: 200, body: { id: randomUUID() } };
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };

  /** Waits until an email to this address (with this subject, if given) arrives, and returns it. */
  async function emailTo(address: string, subject?: string, timeoutMs = 120_000) {
    const until = Date.now() + timeoutMs;
    const find = () =>
      received.find((r) => r.body?.to?.includes(address) && (subject === undefined || r.body.subject === subject));
    while (!find() && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    const found = find();
    assert.ok(found, `no email to ${address}${subject ? ` about "${subject}"` : ""} arrived`);
    return found;
  }

  const close = () => new Promise((resolve) => server.close(resolve));
  return Object.assign(fake, { baseUrl: `http://127.0.0.1:${port}`, emailTo, close });
}
