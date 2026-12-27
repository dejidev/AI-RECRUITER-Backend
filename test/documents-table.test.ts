import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { pageArgs, pageQuery, toPage } from "../src/lib/pagination.js";
import { id } from "../src/schemas/common.schema.js";

// The Document table and its rules, straight against the test database. Each test uses
// its own owners, so it can run alongside other tests, and their rows are removed after.

const owners: string[] = [];
function newOwner() {
  const owner = randomUUID();
  owners.push(owner);
  return owner;
}

after(async () => {
  await db.document.deleteMany({ where: { ownerId: { in: owners } } });
  await db.$disconnect();
});

/** A row as the documents service would write it, for a file that was never uploaded. */
function fakeDocument(ownerId: string, sha256 = randomBytes(32).toString("hex")) {
  return {
    ownerType: "seeker" as const,
    ownerId,
    storageKey: `test/${randomUUID()}.pdf`,
    sha256,
    sizeBytes: 1234,
    mimeType: "application/pdf",
    originalName: "cv.pdf",
  };
}

test("a new document gets a UUIDv7 id, pending status and timestamps", async () => {
  const doc = await db.document.create({ data: fakeDocument(newOwner()) });
  assert.ok(id.safeParse(doc.id).success, `${doc.id} is a UUIDv7`);
  assert.equal(doc.status, "pending");
  assert.equal(doc.text, null);
  assert.equal(doc.deleteAfter, null);
  assert.ok(doc.createdAt instanceof Date && doc.updatedAt instanceof Date);
});

test("an owner's documents page newest first, without anyone else's", async () => {
  const owner = newOwner();
  const created: string[] = [];
  for (let n = 0; n < 5; n++) created.push((await db.document.create({ data: fakeDocument(owner) })).id);
  await db.document.create({ data: fakeDocument(newOwner()) }); // someone else's
  await db.document.create({ data: { ...fakeDocument(owner), ownerType: "account" } }); // same id, other kind of owner

  const seen: string[] = [];
  const pageSizes: number[] = [];
  let cursor: string | undefined;
  do {
    const query = pageQuery.parse({ limit: "2", cursor });
    const rows = await db.document.findMany(pageArgs(query, { ownerType: "seeker" as const, ownerId: owner }));
    const page = toPage(rows, query);
    seen.push(...page.data.map((d) => d.id));
    pageSizes.push(page.data.length);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  assert.deepEqual(pageSizes, [2, 2, 1]);
  assert.deepEqual(seen, created.reverse());
});

test("the same file is stored once per owner, but two owners may each hold it", async () => {
  const [first, second] = [newOwner(), newOwner()];
  const sha256 = randomBytes(32).toString("hex");
  await db.document.create({ data: fakeDocument(first, sha256) });

  await assert.rejects(db.document.create({ data: fakeDocument(first, sha256) }), { code: "P2002" });
  await db.document.create({ data: fakeDocument(second, sha256) });
  assert.equal(await db.document.count({ where: { sha256 } }), 2);
});

test("the database refuses a hash that isn't lowercase hex SHA-256, and empty files", async () => {
  const owner = newOwner();
  const refused = (data: ReturnType<typeof fakeDocument>, check: string) =>
    assert.rejects(db.document.create({ data }), (err: Error) => err.message.includes(check), check);

  const hash = randomBytes(32).toString("hex");
  await refused(fakeDocument(owner, hash.toUpperCase()), "Document_sha256_check");
  await refused(fakeDocument(owner, `${hash.slice(0, 63)}g`), "Document_sha256_check");
  await refused({ ...fakeDocument(owner), sizeBytes: 0 }, "Document_sizeBytes_check");
  assert.equal(await db.document.count({ where: { ownerId: owner } }), 0);
});
