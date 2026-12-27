import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { app } from "../src/app.js";
import { db } from "../src/lib/db.js";
import { healthBody } from "../src/routes/docs.routes.js";

// The host's health check. It does reach the test database, which `npm test`
// migrates just before, but only with a harmless SELECT 1.

const server = app.listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}`;

after(async () => {
  server.close();
  await db.$disconnect();
});

test("GET /health answers 200 when the server and the database work", async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { status: "ok" });
  assert.ok(healthBody.safeParse(body).success, "matches the API docs");
  assert.ok(res.headers.get("x-request-id"), "has the X-Request-Id header the docs promise");
});
