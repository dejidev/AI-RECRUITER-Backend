/**
 * The file types uploads may be, recognised from their contents. A file's name and the
 * type the browser claims are both easy to fake, so neither is trusted.
 */
export const FILE_TYPES = {
  pdf: { mimeType: "application/pdf", extension: "pdf", label: "PDF" },
  docx: {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    label: "DOCX",
  },
  doc: { mimeType: "application/msword", extension: "doc", label: "DOC" },
  png: { mimeType: "image/png", extension: "png", label: "PNG" },
  jpeg: { mimeType: "image/jpeg", extension: "jpg", label: "JPEG" },
  webp: { mimeType: "image/webp", extension: "webp", label: "WebP" },
} as const;

export type FileType = keyof typeof FILE_TYPES;

/** CVs and other documents. */
export const DOCUMENT_TYPES = ["pdf", "doc", "docx"] as const satisfies readonly FileType[];
/** Logos. Not SVG, which can carry scripts. */
export const IMAGE_TYPES = ["png", "jpeg", "webp"] as const satisfies readonly FileType[];

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const JPEG = Buffer.from("ffd8ff", "hex");

const ZIP = Buffer.from("504b0304", "hex");
/** The container old Office files use: Word, but also Excel and PowerPoint. */
const OLE2 = Buffer.from("d0cf11e0a1b11ae1", "hex");
/** The stream every old Word file has, stored as a UTF-16 name inside the container. */
const WORD_STREAM = Buffer.from("WordDocument", "utf16le");

/** Returns the file's real type, or null if it isn't a type we accept. */
export function detectFileType(file: Buffer): FileType | null {
  if (file.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";

  // A DOCX is a ZIP archive holding Word's parts. Any other ZIP, including Excel and
  // PowerPoint files, has a different layout.
  if (startsWith(file, ZIP) && file.includes("[Content_Types].xml") && file.includes("word/")) {
    return "docx";
  }

  if (startsWith(file, OLE2) && file.includes(WORD_STREAM)) return "doc";

  if (startsWith(file, PNG)) return "png";
  if (startsWith(file, JPEG)) return "jpeg";
  if (file.subarray(0, 4).toString("latin1") === "RIFF" && file.subarray(8, 12).toString("latin1") === "WEBP") return "webp";

  return null;
}

function startsWith(file: Buffer, prefix: Buffer) {
  return file.length >= prefix.length && file.subarray(0, prefix.length).equals(prefix);
}
