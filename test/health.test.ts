import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { app } from "../src/app.js";
import { db } from "../src/lib/db.js";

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
  assert.deepEqual(await res.json(), { status: "ok" });
});
