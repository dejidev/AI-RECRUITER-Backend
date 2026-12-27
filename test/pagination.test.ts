import assert from "node:assert/strict";
import { test } from "node:test";
import { pageArgs, pageQuery, toPage } from "../src/lib/pagination.js";

// The cursor pagination helpers. No database: the last test pages through an
// in-memory table with a stand-in for Prisma's findMany.

/** A valid UUIDv7 whose sort order follows n, like real ids follow creation time. */
const v7 = (n: number) => `0193f8c4-${n.toString(16).padStart(4, "0")}-7000-8000-000000000000`;

test("the query string has a default page size and limits", () => {
  assert.deepEqual(pageQuery.parse({}), { limit: 20 });
  assert.deepEqual(pageQuery.parse({ limit: "5", cursor: v7(1) }), { limit: 5, cursor: v7(1) });
  for (const bad of [{ limit: "0" }, { limit: "101" }, { limit: "abc" }, { cursor: "42" }]) {
    assert.ok(!pageQuery.safeParse(bad).success, `refuses ${JSON.stringify(bad)}`);
  }
});

test("pageArgs asks for one extra row, newest first, older than the cursor", () => {
  assert.deepEqual(pageArgs({ limit: 20 }, { accountId: "a" }), {
    where: { AND: [{ accountId: "a" }] },
    orderBy: { id: "desc" },
    take: 21,
  });
  assert.deepEqual(pageArgs({ limit: 20, cursor: v7(9) }, { accountId: "a" }).where, {
    AND: [{ accountId: "a" }, { id: { lt: v7(9) } }],
  });
  assert.deepEqual(pageArgs({ limit: 5 }).where, { AND: [{}] }, "filters are optional");
});

test("toPage gives a nextCursor only when another page follows", () => {
  const rows = [v7(5), v7(4), v7(3)].map((id) => ({ id }));
  assert.deepEqual(toPage(rows, { limit: 3 }), { data: rows, nextCursor: null });
  assert.deepEqual(toPage(rows, { limit: 2 }), { data: rows.slice(0, 2), nextCursor: v7(4) });
  assert.deepEqual(toPage([], { limit: 2 }), { data: [], nextCursor: null });
});

type Row = { id: string; accountId: string };

/** Enough of Prisma's findMany for pageArgs: equality filters, `id: { lt }`, newest first, take. */
function findMany(table: Row[], args: ReturnType<typeof pageArgs>): Row[] {
  const conditions = args.where.AND as Record<string, unknown>[];
  const matches = (row: Row, condition: Record<string, unknown>) =>
    Object.entries(condition).every(([key, value]) =>
      key === "id" ? row.id < (value as { lt: string }).lt : row[key as keyof Row] === value,
    );
  return table
    .filter((row) => conditions.every((c) => matches(row, c)))
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, args.take);
}

test("paging visits every item once, newest first, even if the cursor item is deleted", () => {
  // 45 rows for account a, mixed with 10 for account b.
  let table: Row[] = [];
  for (let n = 1; n <= 55; n++) table.push({ id: v7(n), accountId: n % 5 === 0 && n <= 50 ? "b" : "a" });
  const expected = table.filter((r) => r.accountId === "a").map((r) => r.id).reverse();
  assert.equal(expected.length, 45);

  const seen: string[] = [];
  const pageSizes: number[] = [];
  let cursor: string | undefined;
  do {
    const query = pageQuery.parse({ limit: "20", cursor });
    const page = toPage(findMany(table, pageArgs(query, { accountId: "a" })), query);
    seen.push(...page.data.map((r) => r.id));
    pageSizes.push(page.data.length);
    cursor = page.nextCursor ?? undefined;
    // Someone deletes the last item of the first page before the second page loads.
    if (pageSizes.length === 1) table = table.filter((r) => r.id !== cursor);
  } while (cursor);

  assert.deepEqual(pageSizes, [20, 20, 5]);
  assert.deepEqual(seen, expected, "every item once, newest first, none from account b");
});
