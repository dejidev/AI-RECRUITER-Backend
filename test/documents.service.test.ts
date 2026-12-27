import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { contentDisposition, MemoryStorage } from "../src/lib/storage.js";
import { documentsService, MAX_DOCUMENT_BYTES, type Owner } from "../src/services/documents.service.js";
import { makeDocx } from "./make-docx.js";
import { makePdf } from "./make-pdf.js";

// Milestone 6's "done when": upload, hash reuse and download. Real test database, files
// kept in memory. Each test uses its own owners and storage; their rows are removed after.

const ownerIds: string[] = [];
function newOwner(type: Owner["type"] = "seeker"): Owner {
  const owner = { type, id: randomUUID() };
  ownerIds.push(owner.id);
  return owner;
}

after(async () => {
  await db.document.deleteMany({ where: { ownerId: { in: ownerIds } } });
  await db.$disconnect();
});

const pdf = (text = "Ada Obi") => Buffer.from(makePdf([text, "Software engineer"]));
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const ownersRows = (owner: Owner) => db.document.count({ where: { ownerId: owner.id } });

/** Memory storage that counts uploads. */
class CountingStorage extends MemoryStorage {
  uploads = 0;
  override async put(...args: Parameters<MemoryStorage["put"]>) {
    this.uploads++;
    return super.put(...args);
  }
}

test("storing a file uploads it under a random key and records it", async () => {
  const files = new MemoryStorage();
  const owner = newOwner();
  const file = pdf();
  const { document, reused } = await documentsService(files).store(owner, {
    buffer: file,
    originalName: "  Ada\u0000 Obi CV.pdf\n",
  });

  assert.equal(reused, false);
  assert.match(document.storageKey, /^docs\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/, "no names in keys");
  assert.deepEqual(
    { ...document, id: undefined, storageKey: undefined, createdAt: undefined, updatedAt: undefined },
    {
      id: undefined,
      storageKey: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      ownerType: "seeker",
      ownerId: owner.id,
      sha256: sha256(file),
      sizeBytes: file.length,
      mimeType: "application/pdf",
      originalName: "Ada Obi CV.pdf",
      text: null,
      status: "pending",
      deleteAfter: null,
    },
  );
  assert.deepEqual(files.files.get(document.storageKey), { body: file, contentType: "application/pdf" });
  assert.equal(files.files.size, 1);
});

test("the same file again from the same owner is reused; another owner gets their own copy", async () => {
  const files = new CountingStorage();
  const service = documentsService(files);
  const [owner, other] = [newOwner(), newOwner("account")];
  const file = makeDocx(["Ada Obi", "Software engineer"]);

  const first = await service.store(owner, { buffer: file, originalName: "cv.docx" });
  const again = await service.store(owner, { buffer: Buffer.from(file), originalName: "renamed.docx" });
  assert.equal(again.reused, true);
  assert.equal(again.document.id, first.document.id);
  assert.equal(again.document.originalName, "cv.docx", "the first upload's name is kept");
  assert.equal(files.files.size, 1, "stored once");
  assert.equal(files.uploads, 1, "the copy isn't even uploaded");

  const theirs = await service.store(other, { buffer: file, originalName: "cv.docx" });
  assert.equal(theirs.reused, false, "owners never share files");
  assert.notEqual(theirs.document.storageKey, first.document.storageKey);
  assert.equal(theirs.document.mimeType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(files.files.size, 2);
});

test("a download link lasts 5 minutes and saves the file under its name, with its real extension", async () => {
  const files = new MemoryStorage();
  const service = documentsService(files);
  const owner = newOwner();
  const { document } = await service.store(owner, { buffer: pdf(), originalName: "Ada Obi CV.pdf" });

  const before = Date.now();
  const { url, expiresAt } = await service.downloadLink(document);
  const link = new URL(url);
  assert.equal(link.pathname, `/${document.storageKey}`);
  assert.equal(link.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(link.searchParams.get("response-content-disposition"), contentDisposition("Ada Obi CV.pdf"));
  assert.ok(Math.abs(expiresAt.getTime() - (before + 300_000)) < 5_000, "expiresAt is 5 minutes away");

  // A PDF uploaded as "cv.html" must not be saved as a web page.
  const renamed = { ...document, originalName: "cv.html" };
  const disguised = new URL((await service.downloadLink(renamed)).url);
  assert.equal(disguised.searchParams.get("response-content-disposition"), contentDisposition("cv.html.pdf"));
});

test("empty, oversized and non-document files are refused before anything is stored", async () => {
  const files = new MemoryStorage();
  const service = documentsService(files);
  const owner = newOwner();
  const refused = (buffer: Buffer, status: number, code: string) =>
    assert.rejects(service.store(owner, { buffer, originalName: "x" }), { status, code });

  await refused(Buffer.alloc(0), 400, "INVALID_UPLOAD");
  const tooBig = Buffer.alloc(MAX_DOCUMENT_BYTES + 1, " ");
  tooBig.write("%PDF-1.4");
  await refused(tooBig, 413, "FILE_TOO_LARGE");
  await refused(Buffer.from("just some text"), 415, "UNSUPPORTED_MEDIA_TYPE");
  await refused(Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), 415, "UNSUPPORTED_MEDIA_TYPE");

  assert.equal(files.files.size, 0);
  assert.equal(await ownersRows(owner), 0);
});

test("the same file uploaded twice at once is kept once, and the extra upload is removed", async () => {
  // Holds each upload until both have arrived, so both find no copy before either records one.
  class RacingStorage extends MemoryStorage {
    private waiting: (() => void)[] = [];
    override async put(key: string, body: Buffer, options: { contentType: string; sha256: string }) {
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        if (this.waiting.length === 2) for (const go of this.waiting) go();
      });
      return super.put(key, body, options);
    }
  }
  const files = new RacingStorage();
  const service = documentsService(files);
  const owner = newOwner();
  const file = pdf("Uploaded twice");

  const results = await Promise.all([
    service.store(owner, { buffer: file, originalName: "a.pdf" }),
    service.store(owner, { buffer: file, originalName: "b.pdf" }),
  ]);

  assert.deepEqual(results.map((r) => r.reused).sort(), [false, true]);
  assert.equal(results[0].document.id, results[1].document.id);
  assert.deepEqual([...files.files.keys()], [results[0].document.storageKey], "only the recorded upload is left");
  assert.equal(await ownersRows(owner), 1);
});

test("an owner finds only their own documents", async () => {
  const service = documentsService(new MemoryStorage());
  const [owner, other] = [newOwner(), newOwner()];
  const { document } = await service.store(owner, { buffer: pdf(), originalName: "cv.pdf" });

  assert.equal((await service.findOwned(owner, document.id)).id, document.id);
  await assert.rejects(service.findOwned(other, document.id), { status: 404, code: "NOT_FOUND" });
  await assert.rejects(service.findOwned({ type: "account", id: owner.id }, document.id), { status: 404 });
});

test("deleting removes the file and its record, and can be repeated", async () => {
  const files = new MemoryStorage();
  const service = documentsService(files);
  const owner = newOwner();
  const { document } = await service.store(owner, { buffer: pdf(), originalName: "cv.pdf" });

  await service.remove(document);
  assert.equal(files.files.size, 0);
  assert.equal(await ownersRows(owner), 0);
  await service.remove(document);

  // The file can be uploaded again afterwards, as a new document.
  const again = await service.store(owner, { buffer: pdf(), originalName: "cv.pdf" });
  assert.equal(again.reused, false);
  assert.notEqual(again.document.id, document.id);
});

test("if the file can't be deleted, the record is kept so the delete can be tried again", async () => {
  class BrokenStorage extends MemoryStorage {
    override async delete(): Promise<void> {
      throw new Error("Storage delete failed: HTTP 503");
    }
  }
  const files = new BrokenStorage();
  const service = documentsService(files);
  const owner = newOwner();
  const { document } = await service.store(owner, { buffer: pdf(), originalName: "cv.pdf" });

  await assert.rejects(service.remove(document), /HTTP 503/);
  assert.equal(await ownersRows(owner), 1);
  assert.equal(files.files.size, 1);
});
