import assert from "node:assert/strict";
import { test } from "node:test";
import { createDb, DB_TIME_LIMITS } from "../src/lib/db.js";

// The database time limits: errors instead of requests that hang. Uses the test database
// with lower limits than the app's, so the tests stay quick. The query limit allows for a
// slow internet connection, where a query's round trip can take over a second.

test("the app has time limits for connecting and for each query", () => {
  assert.ok(DB_TIME_LIMITS.connectMs > 0 && DB_TIME_LIMITS.connectMs <= 60_000);
  assert.ok(DB_TIME_LIMITS.queryMs > 0 && DB_TIME_LIMITS.queryMs <= 60_000);
});

test("a query that runs too long fails at the limit, and the next query still works", async () => {
  const db = createDb({ connectMs: 90_000, queryMs: 5_000 });
  try {
    await db.$queryRaw`SELECT 1`; // connect first, so only the slow query is timed

    const started = Date.now();
    await assert.rejects(db.$queryRaw`SELECT pg_sleep(15)`, /timeout/i);
    const took = Date.now() - started;
    assert.ok(took >= 4_900 && took < 12_000, `gave up after ${took} ms`);

    // The timed-out connection was dropped, not handed to the next query.
    const [row] = await db.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
    assert.equal(row?.ok, 1);
  } finally {
    await db.$disconnect();
  }
});

test("connecting gives up at the limit when the database can't be reached", async () => {
  // 10.255.255.1 is a private address with nothing on it: connecting hangs until the limit.
  const db = createDb({ connectMs: 1_000, queryMs: 5_000 }, "postgresql://user:pass@10.255.255.1:5432/none_test");
  try {
    const started = Date.now();
    await assert.rejects(db.$queryRaw`SELECT 1`);
    const took = Date.now() - started;
    assert.ok(took < 5_000, `gave up after ${took} ms`);
  } finally {
    await db.$disconnect();
  }
});
