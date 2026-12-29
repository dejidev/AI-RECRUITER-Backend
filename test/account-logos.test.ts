import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { MemoryStorage, storage } from "../src/lib/storage.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { makePdf } from "./make-pdf.js";

// Hiring account logos: uploading, replacing, removing, and the public address.

const api = startApi();
const emails = testEmails("account-logos");
const accountIds: string[] = [];
assert.ok(storage instanceof MemoryStorage, "the tests run with STORAGE_DRIVER=memory");
const files = storage;

after(async () => {
  await api.close();
  await db.document.deleteMany({ where: { ownerType: "account", ownerId: { in: accountIds } } });
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const png = (n: number) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(n, 7)]);
const jpeg = Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.alloc(64, 3)]);

async function newAccount(kind = "company") {
  const owner = await signedInUser(api.base, emails);
  const res = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind, name: "Logo Test Ltd" } });
  assert.equal(res.status, 201);
  accountIds.push(res.body.id);
  return { owner, id: res.body.id as string };
}

async function upload(accessToken: string, accountId: string, file: Buffer | null, name = "logo.png") {
  const form = new FormData();
  if (file) form.append("logo", new Blob([new Uint8Array(file)]), name);
  const res = await fetch(`${api.base}/v1/accounts/${accountId}/logo`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  return { status: res.status, body: (await res.json()) as any }; // each test checks the shape it expects
}

/** Fetches a logo address without following the redirect. */
const fetchLogo = (path: string) => fetch(api.base + path, { redirect: "manual" });
const logoDocuments = (accountId: string) => db.document.findMany({ where: { ownerType: "account", ownerId: accountId } });

test("owners upload a logo, served at a stable public address, and replacing it deletes the old one", async () => {
  const { owner, id } = await newAccount();
  const first = await upload(owner.accessToken, id, png(100));
  assert.equal(first.status, 200);
  const [document] = await logoDocuments(id);
  assert.ok(document);
  assert.equal(first.body.logoUrl, `/v1/accounts/${id}/logo?v=${document.id}`);
  assert.equal(document.mimeType, "image/png");
  assert.equal(document.status, "processed", "no text to read from a logo");
  assert.ok(files.files.has(document.storageKey));

  const res = await fetchLogo(first.body.logoUrl);
  assert.equal(res.status, 302, "public: no sign-in needed");
  assert.match(res.headers.get("location") ?? "", new RegExp(`^memory://files/${document.storageKey}\\?X-Amz-Expires=300`));
  assert.equal(res.headers.get("cache-control"), "private, max-age=240");

  const second = await upload(owner.accessToken, id, jpeg, "logo.jpg");
  assert.equal(second.status, 200);
  assert.notEqual(second.body.logoUrl, first.body.logoUrl, "a new address, so caches show the new logo");
  const documents = await logoDocuments(id);
  assert.deepEqual(documents.map((d) => d.mimeType), ["image/jpeg"], "the old logo is deleted");
  assert.equal(files.files.has(document.storageKey), false);

  const same = await upload(owner.accessToken, id, jpeg, "again.jpg");
  assert.equal(same.body.logoUrl, second.body.logoUrl, "the same image is stored once");
  assert.equal((await logoDocuments(id)).length, 1);

  const removed = await call(api.base, `/v1/accounts/${id}/logo`, { method: "DELETE", token: owner.accessToken });
  assert.equal(removed.status, 204);
  assert.deepEqual(await logoDocuments(id), []);
  assert.equal((await call(api.base, `/v1/accounts/${id}`, { token: owner.accessToken })).body.logoUrl, null);
  assert.equal((await fetchLogo(second.body.logoUrl)).status, 404);
  assert.equal((await call(api.base, `/v1/accounts/${id}/logo`, { method: "DELETE", token: owner.accessToken })).status, 204, "again is fine");
});

test("logos are small PNG, JPEG or WebP images, for companies and agencies only", async () => {
  const { owner, id } = await newAccount("agency");
  const refusals: [Buffer | null, number, string][] = [
    [Buffer.from(makePdf(["Not a logo"])), 415, "UNSUPPORTED_MEDIA_TYPE"],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 415, "UNSUPPORTED_MEDIA_TYPE"],
    [png(2 * 1024 * 1024), 413, "FILE_TOO_LARGE"],
    [png(5 * 1024 * 1024), 413, "FILE_TOO_LARGE"],
    [Buffer.alloc(0), 400, "INVALID_UPLOAD"],
    [null, 400, "INVALID_UPLOAD"],
  ];
  for (const [file, status, code] of refusals) {
    const res = await upload(owner.accessToken, id, file);
    assert.equal(res.status, status, `${code} ${file?.length}`);
    assert.equal(res.body.error.code, code);
  }
  assert.deepEqual(await logoDocuments(id), [], "nothing stored");

  const webp = Buffer.from("RIFF\x10\0\0\0WEBPVP8 \0\0\0\0", "latin1");
  assert.equal((await upload(owner.accessToken, id, webp, "logo.webp")).status, 200);

  const individual = await newAccount("individual");
  const refused = await upload(individual.owner.accessToken, individual.id, png(10));
  assert.equal(refused.status, 409);
});

test("only owners and admins change the logo, and others' accounts answer 404", async () => {
  const { owner, id } = await newAccount();
  const [lead, outsider] = [await signedInUser(api.base, emails), await signedInUser(api.base, emails)];
  await db.membership.create({ data: { accountId: id, userId: lead.userId, role: "lead_hiring_manager" } });
  assert.equal((await upload(lead.accessToken, id, png(10))).status, 403);
  assert.equal((await call(api.base, `/v1/accounts/${id}/logo`, { method: "DELETE", token: lead.accessToken })).status, 403);
  assert.equal((await upload(outsider.accessToken, id, png(10))).status, 404);
  assert.deepEqual(await logoDocuments(id), []);

  assert.equal((await upload(owner.accessToken, id, png(10))).status, 200);
  assert.equal((await fetchLogo("/v1/accounts/0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e/logo")).status, 404);
  assert.equal((await fetchLogo("/v1/accounts/not-an-id/logo")).status, 400);
});
