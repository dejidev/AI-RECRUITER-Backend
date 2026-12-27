import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import { z } from "zod";
import { app } from "../src/app.js";
import { env } from "../src/env.js";
import { HttpError } from "../src/lib/http.js";
import { errorHandler } from "../src/middleware/errors.js";
import { limit } from "../src/middleware/rate-limit.js";
import { requestLogger } from "../src/middleware/request-logger.js";
import { errorBody } from "../src/schemas/common.schema.js";

// The error format and status codes. No request here reaches the database:
// each one fails before it would.

/** A tiny app for errors the real routes can't produce on demand. */
const extra = express();
extra.use(requestLogger);
extra.use(express.json());
extra.post("/validate", (req) => {
  z.object({ email: z.email("Please enter a valid email"), age: z.number().optional() }).parse(req.body);
});
extra.get("/crash", () => {
  throw new Error("could not connect to postgres://admin:secret@db");
});
extra.get("/named", () => {
  throw new HttpError(409, "Already done", {
    code: "CONFLICT",
    details: [{ field: "slug", message: "is taken" }],
  });
});
extra.get("/limited", limit(1, 1), (_req, res) => {
  res.json({ ok: true });
});
extra.use(errorHandler);

const servers = [app.listen(0), extra.listen(0)];
const [api, extraApp] = servers.map((s) => `http://localhost:${(s.address() as AddressInfo).port}`);
after(() => servers.forEach((s) => s.close()));

type Result = { status: number; requestId: string | null; body: any };

async function call(base: string | undefined, path: string, init: RequestInit = {}): Promise<Result> {
  const res = await fetch(base + path, init);
  return { status: res.status, requestId: res.headers.get("x-request-id"), body: await res.json() };
}

const postJson = (body: string): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body,
});

/**
 * Checks the standard error shape, status and code, and returns the error object.
 * Every error here is also checked against the Error schema in the API docs.
 */
function assertError(res: Result, status: number, code: string) {
  assert.equal(res.status, status);
  assert.deepEqual(Object.keys(res.body), ["error"], "nothing outside `error`");
  const documented = errorBody.safeParse(res.body);
  assert.ok(documented.success, `matches the documented Error schema: ${documented.error?.message}`);
  const { error } = res.body;
  assert.equal(error.code, code);
  assert.ok(typeof error.message === "string" && error.message.length > 0, "has a message");
  assert.equal(error.requestId, res.requestId, "requestId matches the X-Request-Id header");
  return error;
}

test("unknown routes are 404 NOT_FOUND", async () => {
  for (const path of ["/v1", "/v1/anything", "/nope"]) {
    const error = assertError(await call(api, path), 404, "NOT_FOUND");
    assert.equal(error.details, undefined, "no details when there is nothing to list");
  }
});

test("every response has a request id, and a safe incoming one is reused", async () => {
  const own = await fetch(`${api}/v1/x`, { headers: { "X-Request-Id": "abc-123" } });
  assert.equal(own.headers.get("x-request-id"), "abc-123");
  const unsafe = await fetch(`${api}/v1/x`, { headers: { "X-Request-Id": "has spaces" } });
  assert.match(unsafe.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/);
});

// The body is read before routing, so any path shows these two.
test("malformed JSON is 400 INVALID_JSON", async () => {
  assertError(await call(api, "/v1/anything", postJson("{oops")), 400, "INVALID_JSON");
});

test("a body over 200 KB is 413 PAYLOAD_TOO_LARGE", async () => {
  const big = JSON.stringify({ text: "a".repeat(300_000) });
  assertError(await call(api, "/v1/anything", postJson(big)), 413, "PAYLOAD_TOO_LARGE");
});

test("invalid fields are 400 VALIDATION_FAILED, each listed in details", async () => {
  const body = JSON.stringify({ email: "not-an-email", age: "forty" });
  const error = assertError(await call(extraApp, "/validate", postJson(body)), 400, "VALIDATION_FAILED");
  assert.deepEqual(
    error.details.map((d: { field: string }) => d.field),
    ["email", "age"],
  );
  assert.equal(error.details[0].message, "Please enter a valid email");
});

test("a code and details named by the thrower pass through unchanged", async () => {
  const error = assertError(await call(extraApp, "/named"), 409, "CONFLICT");
  assert.equal(error.message, "Already done");
  assert.deepEqual(error.details, [{ field: "slug", message: "is taken" }]);
});

test("unexpected errors are 500 INTERNAL_ERROR and reveal nothing", async () => {
  const res = await call(extraApp, "/crash");
  const error = assertError(res, 500, "INTERNAL_ERROR");
  assert.equal(error.message, "Something went wrong");
  assert.ok(!JSON.stringify(res.body).includes("secret"), "the real error stays in the logs");
});

test("too many requests are 429 RATE_LIMITED", async () => {
  env.RATE_LIMIT = "on"; // .env.test turns limits off for the other tests
  try {
    assert.equal((await call(extraApp, "/limited")).status, 200);
    assertError(await call(extraApp, "/limited"), 429, "RATE_LIMITED");
  } finally {
    env.RATE_LIMIT = "off";
  }
});

test("HttpError picks a code from the status unless one is named", () => {
  assert.equal(new HttpError(400, "x").code, "BAD_REQUEST");
  assert.equal(new HttpError(401, "x").code, "UNAUTHENTICATED");
  assert.equal(new HttpError(404, "x").code, "NOT_FOUND");
  assert.equal(new HttpError(410, "x").code, "GONE");
  assert.equal(new HttpError(418, "x").code, "BAD_REQUEST");
  assert.equal(new HttpError(503, "x").code, "INTERNAL_ERROR");
  assert.equal(new HttpError(404, "x", { code: "GONE" }).code, "GONE");
});
