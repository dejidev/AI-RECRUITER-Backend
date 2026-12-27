// Checks the configured S3 storage end to end, the way the app uses it: upload, signed
// download, delete. Run after setting up or changing storage keys:
//
//   npm run check:storage
//
// It writes one small file under checks/ and deletes it again. Nothing secret is printed.

import { createHash, randomUUID } from "node:crypto";
import { env } from "../src/env.js";
import { contentDisposition, storage } from "../src/lib/storage.js";

if (env.storage.driver !== "s3") {
  console.error("STORAGE_DRIVER is memory: there is no storage account to check.");
  process.exit(1);
}
const { bucket, endpoint } = env.storage;

const key = `checks/${randomUUID()}.txt`;
const body = Buffer.from(`Storage check, ${new Date().toISOString()}\n`);
const sha256 = createHash("sha256").update(body).digest("hex");
// Quotes, a line break and non-English letters: all must survive as a safe download name.
const filename = 'Ọlá "CV"\r\n2026.txt';

let failures = 0;
async function check(name: string, run: () => Promise<void>) {
  try {
    await run();
    console.log(`✔ ${name}`);
  } catch (err) {
    failures++;
    console.log(`✖ ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
function expect(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

console.log(`Checking bucket "${bucket}"`);
try {
  await check("upload", () => storage.put(key, body, { contentType: "text/plain", sha256 }));

  await check("an upload whose bytes don't match its hash is refused", async () => {
    const wrong = createHash("sha256").update("something else").digest("hex");
    const outcome = await storage
      .put(`checks/${randomUUID()}.txt`, body, { contentType: "text/plain", sha256: wrong })
      .then(() => "accepted", (err: Error) => err.message);
    expect(outcome !== "accepted", "storage accepted bytes that don't match the signed hash");
    // Refused by storage itself, not lost to a failed connection.
    expect(/HTTP 4\d\d/.test(outcome), outcome);
  });

  await check("the file can't be read without a signed link", async () => {
    const res = await fetch(`${endpoint}/${bucket}/${key}`);
    expect(res.status === 403 || res.status === 401, `got HTTP ${res.status}, expected 403`);
  });

  const url = await storage.downloadUrl(key, { filename, expiresInSeconds: 60 });

  await check("a signed link downloads the file under a safe name", async () => {
    const res = await fetch(url);
    expect(res.status === 200, `got HTTP ${res.status}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(body), "the bytes differ from the upload");
    const disposition = res.headers.get("content-disposition");
    expect(disposition === contentDisposition(filename), `Content-Disposition was ${JSON.stringify(disposition)}`);
  });

  await check("a link with a changed expiry is refused", async () => {
    const tampered = new URL(url);
    tampered.searchParams.set("X-Amz-Expires", "604800");
    const res = await fetch(tampered);
    expect(res.status === 403, `got HTTP ${res.status}, expected 403`);
  });

  await check("delete, twice", async () => {
    await storage.delete(key);
    await storage.delete(key);
    const res = await fetch(url);
    expect(res.status === 404, `after deleting, the link gave HTTP ${res.status}, expected 404`);
  });
} finally {
  await storage.delete(key).catch(() => {});
}

console.log(failures ? `${failures} check(s) failed.` : "Storage works.");
process.exit(failures ? 1 : 0);
