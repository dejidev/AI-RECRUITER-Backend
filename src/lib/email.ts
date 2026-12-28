import { randomUUID } from "node:crypto";
import { env } from "../env.js";
import { logger } from "./logger.js";

/*
 * Sending email. Only the worker sends (src/queue/handlers.ts): requests queue a job and
 * answer straight away, and a failed send is retried. EMAIL_DRIVER picks how it goes out.
 */

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendOptions {
  /** The same key within 24 hours sends once, so a retried job can't send twice. */
  idempotencyKey?: string;
}

export interface EmailSender {
  /** Sends the email and returns the provider's id for it. Throws if it wasn't accepted. */
  send(email: Email, options?: SendOptions): Promise<{ id: string }>;
}

export interface ResendSettings {
  from: string;
  apiKey: string;
  baseUrl: string;
}

/** Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email). */
export function resendSender({ from, apiKey, baseUrl }: ResendSettings): EmailSender {
  return {
    async send(email, options = {}) {
      const res = await fetch(`${baseUrl}/emails`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        },
        body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        // Only the status and Resend's error name: its message can repeat the address,
        // and this error ends up in logs and Sentry.
        const body = (await res.json().catch(() => null)) as { name?: unknown } | null;
        const name = typeof body?.name === "string" && /^\w{1,64}$/.test(body.name) ? body.name : "unknown_error";
        throw new Error(`Resend refused the email: ${res.status} ${name}`);
      }
      const body = (await res.json()) as { id?: unknown };
      if (typeof body.id !== "string") throw new Error("Resend accepted the email but sent back no id");
      return { id: body.id };
    },
  };
}

/** Writes each email to the log instead of sending it. For local work only: links included. */
export function logSender(from: string, log: Pick<typeof logger, "info"> = logger): EmailSender {
  return {
    async send(email) {
      const id = randomUUID();
      log.info({ email: { id, from, to: email.to, subject: email.subject } }, `Email not sent (EMAIL_DRIVER=log):\n${email.text}`);
      return { id };
    },
  };
}

/** Keeps sent emails in memory, for tests to read. */
export class MemorySender implements EmailSender {
  readonly sent: (Email & { id: string; from: string; idempotencyKey?: string })[] = [];

  constructor(private readonly from: string) {}

  async send(email: Email, options: SendOptions = {}) {
    const id = randomUUID();
    this.sent.push({ ...email, id, from: this.from, idempotencyKey: options.idempotencyKey });
    return { id };
  }
}

/** The sender the app uses, chosen by EMAIL_DRIVER. */
export const emailSender: EmailSender =
  env.email.driver === "resend"
    ? resendSender(env.email)
    : env.email.driver === "log"
      ? logSender(env.email.from)
      : new MemorySender(env.email.from);

if (env.email.driver === "log") {
  logger.warn("EMAIL_DRIVER=log: emails are written to the log, links included, and not sent. For local work only");
} else if (env.email.driver === "memory") {
  logger.warn("EMAIL_DRIVER=memory: emails are kept in memory and never sent");
}
