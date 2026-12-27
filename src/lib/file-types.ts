/**
 * The file types uploads may be, recognised from their contents. A file's name and the
 * type the browser claims are both easy to fake, so neither is trusted.
 */
export const FILE_TYPES = {
  pdf: { mimeType: "application/pdf", extension: "pdf" },
  docx: {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
  },
  doc: { mimeType: "application/msword", extension: "doc" },
} as const;

export type FileType = keyof typeof FILE_TYPES;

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

  return null;
}

function startsWith(file: Buffer, prefix: Buffer) {
  return file.length >= prefix.length && file.subarray(0, prefix.length).equals(prefix);
}
