import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { id, idParams } from "../src/schemas/common.schema.js";

// Ids are UUIDv7s created by the database. This reaches the test database,
// but only to ask it for ids: nothing is written.

after(() => db.$disconnect());

test("the database creates UUIDv7 ids that sort in creation order", async () => {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT uuidv7()::text AS id FROM generate_series(1, 5)`;
  const ids = rows.map((r) => r.id);

  for (const value of ids) assert.ok(id.safeParse(value).success, `${value} is a UUIDv7`);
  assert.equal(new Set(ids).size, 5, "all different");
  assert.deepEqual([...ids].sort(), ids, "sorting by id gives creation order");
});

test("the id validator accepts only UUIDv7s", () => {
  assert.ok(id.safeParse("0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e").success);
  for (const bad of ["3b241101-e2bb-4255-8caf-4136c566a962", "42", "", "not-an-id"]) {
    assert.ok(!id.safeParse(bad).success, `refuses ${JSON.stringify(bad)}`);
  }
  const result = idParams.safeParse({ id: "42" });
  assert.equal(result.error?.issues[0]?.message, "must be a valid id");
});
