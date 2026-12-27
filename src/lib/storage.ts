import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { env } from "../env.js";
import { logger } from "./logger.js";

/**
 * Where uploaded files are kept. Keys are paths such as `docs/2026/12/<uuid>.pdf`, never
 * names. Only services/documents.service.ts should use this; everything else works with
 * Document records.
 */
export interface FileStorage {
  /** Saves the bytes. `sha256` (hex) lets the storage check that they arrived intact. */
  put(key: string, body: Buffer, options: { contentType: string; sha256: string }): Promise<void>;
  /** Deletes the file. Deleting a file that is already gone is not an error. */
  delete(key: string): Promise<void>;
  /** A link that downloads the file as `filename` and stops working after the given time. */
  downloadUrl(key: string, options: { filename: string; expiresInSeconds: number }): Promise<string>;
}

export interface S3Settings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * Any S3-compatible storage: Cloudflare R2, Neon Object Storage or AWS S3. Uses path-style
 * addresses (`<endpoint>/<bucket>/<key>`), which all three accept. `send` is only swapped
 * in tests.
 */
export function s3Storage(settings: S3Settings, send: typeof fetch = fetch): FileStorage {
  const client = new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: "s3",
    region: settings.region,
  });
  const urlFor = (key: string) =>
    `${settings.endpoint}/${encodeURIComponent(settings.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;

  async function call(action: string, key: string, init: RequestInit) {
    const res = await send(await client.sign(urlFor(key), init));
    if (!res.ok) {
      const reply = (await res.text()).slice(0, 300);
      throw new Error(`Storage ${action} failed for ${key}: HTTP ${res.status} ${reply}`);
    }
  }

  return {
    put: (key, body, { contentType, sha256 }) =>
      call("upload", key, {
        method: "PUT",
        body: new Uint8Array(body),
        headers: { "Content-Type": contentType, "X-Amz-Content-Sha256": sha256 },
      }),

    delete: (key) => call("delete", key, { method: "DELETE" }),

    async downloadUrl(key, { filename, expiresInSeconds }) {
      const url = new URL(urlFor(key));
      url.searchParams.set("X-Amz-Expires", String(expiresInSeconds));
      url.searchParams.set("response-content-disposition", contentDisposition(filename));
      const signed = await client.sign(url.toString(), { method: "GET", aws: { signQuery: true } });
      return signed.url;
    },
  };
}

/** Keeps files in this process, so tests need no storage account. Lost when it stops. */
export class MemoryStorage implements FileStorage {
  readonly files = new Map<string, { body: Buffer; contentType: string }>();

  async put(key: string, body: Buffer, options: { contentType: string; sha256: string }) {
    // Real storage refuses a body that doesn't match its hash; so does this one.
    if (createHash("sha256").update(body).digest("hex") !== options.sha256) {
      throw new Error(`Storage upload failed for ${key}: the body doesn't match its SHA-256`);
    }
    this.files.set(key, { body: Buffer.from(body), contentType: options.contentType });
  }

  async delete(key: string) {
    this.files.delete(key);
  }

  async downloadUrl(key: string, options: { filename: string; expiresInSeconds: number }) {
    const url = new URL(`memory://files/${key}`);
    url.searchParams.set("X-Amz-Expires", String(options.expiresInSeconds));
    url.searchParams.set("response-content-disposition", contentDisposition(options.filename));
    return url.toString();
  }
}

/**
 * The Content-Disposition a download link asks for: always `attachment`, so browsers save
 * the file instead of opening it. The name keeps its letters (also non-English ones, via
 * `filename*`) but loses quotes, slashes and control characters.
 */
export function contentDisposition(filename: string): string {
  const safe = filename.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").trim().slice(0, 200) || "download";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** The storage the app uses, chosen by STORAGE_DRIVER. */
export const storage: FileStorage =
  env.storage.driver === "s3" ? s3Storage(env.storage) : new MemoryStorage();

if (env.storage.driver === "memory") {
  logger.warn("STORAGE_DRIVER=memory: uploaded files are kept in memory and lost when the server stops");
}
