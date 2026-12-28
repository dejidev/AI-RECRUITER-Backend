import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { app } from "../src/app.js";

/** Starts the real app on a free port. */
export function startApi() {
  const server = app.listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { base, close };
}

export interface Reply {
  status: number;
  headers: Headers;
  body: any; // each test checks the shape it expects
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  /** An access token, sent as Authorization: Bearer. */
  token?: string;
  /** A refresh token, sent as the refresh cookie. */
  refreshToken?: string;
  headers?: Record<string, string>;
}

export async function call(base: string, path: string, options: CallOptions = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.refreshToken) headers.Cookie = `refresh_token=${options.refreshToken}`;
  const res = await fetch(base + path, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

/** The refresh cookie a response set: its value and attributes, or null. */
export function refreshCookie(reply: Reply) {
  const raw = reply.headers.getSetCookie().find((c) => c.startsWith("refresh_token="));
  if (!raw) return null;
  const [pair = "", ...attributes] = raw.split(";").map((p) => p.trim());
  const value = decodeURIComponent(pair.slice("refresh_token=".length));
  const attrs = new Map(
    attributes.map((a) => {
      const [k = "", v = ""] = a.split("=");
      return [k.toLowerCase(), v] as const;
    }),
  );
  return { value, attrs };
}

/** A fresh address at test.example, remembered so the test can delete its user after. */
export function testEmails(prefix: string) {
  const all: string[] = [];
  return {
    all,
    next() {
      const email = `${prefix}-${randomUUID()}@test.example`;
      all.push(email);
      return email;
    },
  };
}
