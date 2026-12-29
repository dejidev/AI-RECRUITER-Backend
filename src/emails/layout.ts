import { env } from "../env.js";

/*
 * The shared look of every email, in two versions: plain text and simple HTML that email
 * apps display reliably (inline styles, no images, no scripts). Templates pass plain text,
 * which is escaped here, so nothing a user typed can become HTML.
 */

export interface Message {
  subject: string;
  text: string;
  html: string;
}

export interface Content {
  subject: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  /** Smaller text at the end, such as why the email was sent. */
  footer: string[];
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** A page of the frontend, such as /verify-email?token=..., which the emails link to. */
export function frontendLink(path: string, params: Record<string, string> = {}): string {
  // Relative to FRONTEND_URL, so a frontend served under a path (https://x.example/app) keeps it.
  const url = new URL(path.replace(/^\/+/, ""), `${env.FRONTEND_URL}/`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

const P = "margin:0 0 16px;line-height:1.5";

/** A time as people in Nigeria read it, in West Africa Time: "29 December 2026 at 07:15". */
export function formatTime(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Lagos" }).format(at);
}

export function render({ subject, paragraphs, button, footer }: Content): Message {
  const text = [
    ...paragraphs,
    ...(button ? [`${button.label}: ${button.url}`] : []),
    "--",
    ...footer,
  ].join("\n\n");

  const buttonHtml = button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(button.url)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:bold">${escapeHtml(button.label)}</a></p>
<p style="${P};font-size:13px;color:#57534e">If the button doesn't work, copy this link into your browser:<br><a href="${escapeHtml(button.url)}" style="color:#1d4ed8;word-break:break-all">${escapeHtml(button.url)}</a></p>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">
<p style="margin:0 0 24px;font-size:18px;font-weight:bold">AI Recruiter</p>
${paragraphs.map((p) => `<p style="${P}">${escapeHtml(p)}</p>`).join("\n")}
${buttonHtml}
<hr style="border:none;border-top:1px solid #e7e5e4;margin:24px 0">
${footer.map((p) => `<p style="${P};font-size:13px;color:#57534e">${escapeHtml(p)}</p>`).join("\n")}
</div>
</body>
</html>`;

  return { subject, text, html };
}
