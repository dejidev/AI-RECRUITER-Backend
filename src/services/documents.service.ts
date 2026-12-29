import { createHash, randomUUID } from "node:crypto";
import { db } from "../lib/db.js";
import { detectFileType, DOCUMENT_TYPES, FILE_TYPES, type FileType } from "../lib/file-types.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { storage, type FileStorage } from "../lib/storage.js";
import { Prisma, type Document, type DocumentOwner, type DocumentStatus } from "../generated/prisma/client.js";

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const DOWNLOAD_LINK_SECONDS = 5 * 60;

/** What a caller accepts. CVs take the defaults; logos accept images, smaller. */
export interface StoreOptions {
  types?: readonly FileType[];
  maxBytes?: number;
  /** Starts as pending, for text extraction; "processed" for files with no text, such as logos. */
  status?: DocumentStatus;
  /** What the files are called in refusals, such as "Logos". */
  noun?: string;
}

/** "PDF, DOC or DOCX". */
const typeList = (types: readonly FileType[]) => {
  const labels = types.map((t) => FILE_TYPES[t].label);
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}` : (labels[0] ?? "");
};

/** The seeker or hiring account a file belongs to. */
export interface Owner {
  type: DocumentOwner;
  id: string;
}

/**
 * Stored files: the bytes in object storage, a Document row about them in the database.
 * Everything that creates, downloads or deletes a file goes through here, so the two stay
 * in step. Permission checks belong to the caller (seeker resumes, applications, logos):
 * pass in only a document the user may see.
 *
 * Built from a storage so tests can swap it; the app uses `documents` below.
 */
export function documentsService(files: FileStorage) {
  /**
   * Checks the file, then stores it for the owner. The same file (same SHA-256) from the
   * same owner is stored once: the existing record comes back with `reused: true`.
   */
  async function store(owner: Owner, file: { buffer: Buffer; originalName: string }, options: StoreOptions = {}) {
    const { types = DOCUMENT_TYPES, maxBytes = MAX_DOCUMENT_BYTES, status = "pending", noun = "Files" } = options;
    const { buffer } = file;
    if (buffer.length === 0) throw new HttpError(400, "The file is empty", { code: "INVALID_UPLOAD" });
    if (buffer.length > maxBytes) {
      throw new HttpError(413, `${noun} must be ${maxBytes / (1024 * 1024)} MB or smaller`, { code: "FILE_TOO_LARGE" });
    }
    const type = detectFileType(buffer);
    if (!type || !types.includes(type)) {
      throw new HttpError(415, `${noun} must be ${typeList(types)}`, { code: "UNSUPPORTED_MEDIA_TYPE" });
    }

    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const existing = await findByHash(owner, sha256);
    if (existing) return { document: existing, reused: true };

    const { mimeType, extension } = FILE_TYPES[type];
    const now = new Date();
    const month = String(now.getUTCMonth() + 1).padStart(2, "0");
    const storageKey = `docs/${now.getUTCFullYear()}/${month}/${randomUUID()}.${extension}`;

    // Upload first: if the record can't be written, the upload is removed again. The other
    // order could leave a record pointing at a file that doesn't exist.
    await files.put(storageKey, buffer, { contentType: mimeType, sha256 });
    try {
      const document = await db.document.create({
        data: {
          ownerType: owner.type,
          ownerId: owner.id,
          storageKey,
          sha256,
          sizeBytes: buffer.length,
          mimeType,
          originalName: cleanName(file.originalName),
          status,
        },
      });
      return { document, reused: false };
    } catch (err) {
      await removeUnused(storageKey);
      // The same file arrived twice at once and the other upload was recorded first.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const winner = await findByHash(owner, sha256);
        if (winner) return { document: winner, reused: true };
      }
      throw err;
    }
  }

  /** The owner's document with this id. 404 if there's none, including someone else's. */
  async function findOwned(owner: Owner, id: string) {
    const document = await db.document.findFirst({ where: { id, ownerType: owner.type, ownerId: owner.id } });
    if (!document) throw new HttpError(404, "Document not found");
    return document;
  }

  /** A link that downloads the file for the next 5 minutes, and when it stops working. */
  async function downloadLink(document: Pick<Document, "storageKey" | "originalName" | "mimeType">) {
    // Taken before signing, so the link never outlives the time given here.
    const expiresAt = new Date(Date.now() + DOWNLOAD_LINK_SECONDS * 1000);
    const url = await files.downloadUrl(document.storageKey, {
      filename: downloadName(document),
      expiresInSeconds: DOWNLOAD_LINK_SECONDS,
    });
    return { url, expiresAt };
  }

  /**
   * Deletes the file, then its record. If deleting the file fails, the record stays, so
   * nothing is lost track of and the delete can be tried again. Deleting twice is fine.
   */
  async function remove(document: Pick<Document, "id" | "storageKey">) {
    await files.delete(document.storageKey);
    await db.document.deleteMany({ where: { id: document.id } });
  }

  function findByHash(owner: Owner, sha256: string) {
    return db.document.findUnique({
      where: { ownerType_ownerId_sha256: { ownerType: owner.type, ownerId: owner.id, sha256 } },
    });
  }

  async function removeUnused(storageKey: string) {
    try {
      await files.delete(storageKey);
    } catch (err) {
      logger.error({ err, storageKey }, "Could not delete an upload that has no record; delete it by hand");
    }
  }

  return { store, findOwned, downloadLink, remove };
}

export const documents = documentsService(storage);

/** Upload names are kept for downloads only: no control characters, at most 255 characters. */
function cleanName(name: string) {
  const cleaned = Array.from(name.replace(/[\u0000-\u001f\u007f]/g, "").trim()).slice(0, 255).join("");
  return cleaned || "document";
}

/**
 * The name a download is saved under: the uploaded name, ending in the extension of the
 * file's real type, so a PDF named "cv.html" is saved as "cv.html.pdf" and opens as a PDF.
 */
function downloadName(document: Pick<Document, "originalName" | "mimeType">) {
  const type = Object.values(FILE_TYPES).find((t) => t.mimeType === document.mimeType);
  if (!type) return document.originalName;
  const ending = `.${type.extension}`;
  return document.originalName.toLowerCase().endsWith(ending) ? document.originalName : document.originalName + ending;
}
