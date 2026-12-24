import { extractText, getDocumentProxy } from "unpdf";
import WordExtractor from "word-extractor";
import { HttpError } from "../../lib/http.js";

const TYPES = {
  pdf: { magic: "25504446", mime: "application/pdf" },
  docx: {
    magic: "504b0304",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  doc: { magic: "d0cf11e0", mime: "application/msword" },
};

/** Checks the file's real type from its contents, then pulls out text and contact details. */
export async function parseResume(file: Buffer) {
  const magic = file.subarray(0, 4).toString("hex");
  const type = Object.values(TYPES).find((t) => t.magic === magic);
  if (!type) throw new HttpError(400, "Resume must be a PDF, DOC or DOCX file");

  let text: string;
  try {
    if (type === TYPES.pdf) {
      // unpdf takes ownership of the bytes, so give it a copy.
      const pdf = await getDocumentProxy(new Uint8Array(file));
      text = (await extractText(pdf, { mergePages: false })).text.join("\n");
    } else {
      text = (await new WordExtractor().extract(file)).getBody();
    }
  } catch {
    throw new HttpError(400, "We could not read that file. Is it damaged or password-protected?");
  }

  // Postgres text columns reject NUL characters.
  text = text.replaceAll("\0", "").trim();
  return { mimeType: type.mime, text, ...findContactDetails(text) };
}

/** Simple pattern matching. AI extraction is meant to replace this. */
function findContactDetails(text: string) {
  const email = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0].toLowerCase() ?? null;
  const phone =
    text
      .match(/\+?\(?\d[\d ().-]{7,18}\d/g)
      ?.find((p) => {
        const digits = p.replace(/\D/g, "").length;
        return digits >= 10 && digits <= 15;
      }) ?? null;

  // Resumes nearly always open with the candidate's name.
  const firstLine = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const looksLikeName =
    /^\p{L}[\p{L}\p{M}'’.\- ]{1,59}$/u.test(firstLine) &&
    firstLine.split(/\s+/).length <= 5 &&
    !/^(resume|curriculum vitae|cv)$/i.test(firstLine);

  return { name: looksLikeName ? firstLine : (email ?? "Unknown candidate"), email, phone };
}
