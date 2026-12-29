import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "../src/lib/http.js";
import { parseResume } from "../src/services/resume.service.js";
import { makeDocx } from "./make-docx.js";
import { makePdf } from "./make-pdf.js";

// CV parsing, kept from the prototype for resume uploads (milestone 21).
// No server, database or network involved.

const parse = (bytes: Uint8Array) => parseResume(Buffer.from(bytes));
const text = (s: string) => new TextEncoder().encode(s);

/** Passes when the promise fails with a 400 HttpError whose message matches. */
const refusedWith = (message: RegExp) => (err: unknown) =>
  err instanceof HttpError && err.status === 400 && message.test(err.message);

test("reads the text, name, email and phone from a PDF", async () => {
  const cv = await parse(makePdf(["Ada Obi", "ADA@Example.com", "+234 801 234 5678", "Backend engineer"]));
  assert.equal(cv.mimeType, "application/pdf");
  assert.equal(cv.name, "Ada Obi");
  assert.equal(cv.email, "ada@example.com", "emails are lowercased");
  assert.equal(cv.phone, "+234 801 234 5678");
  assert.match(cv.text, /Backend engineer/);
});

test("reads the same details from a Word (DOCX) file", async () => {
  const cv = await parseResume(makeDocx(["Chidi Okeke", "chidi@example.com", "0803 123 4567", "Data analyst & writer"]));
  assert.equal(cv.mimeType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.deepEqual([cv.name, cv.email, cv.phone], ["Chidi Okeke", "chidi@example.com", "0803 123 4567"]);
  assert.match(cv.text, /Data analyst & writer/);
});

test("uses the email as the name when the first line isn't a name", async () => {
  const cv = await parse(makePdf(["Curriculum Vitae", "tunde@example.com"]));
  assert.equal(cv.name, "tunde@example.com");

  const bare = await parse(makePdf(["Curriculum Vitae", "No contact details here"]));
  assert.deepEqual([bare.name, bare.email, bare.phone], ["Unknown candidate", null, null]);
});

test("refuses a file that isn't really a PDF, DOC or DOCX, whatever its name", async () => {
  await assert.rejects(parse(text("just text, renamed to .pdf")), refusedWith(/PDF, DOC or DOCX/));
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(16)]);
  await assert.rejects(parseResume(png), refusedWith(/PDF, DOC or DOCX/), "an image, though the server knows images");
});

test("refuses a damaged PDF with a clear message", async () => {
  await assert.rejects(parse(text("%PDF-1.4\nthis is not really a pdf")), refusedWith(/could not read/i));
});

test("refuses a damaged Word file with a clear message", async () => {
  // Looks like a DOCX (a ZIP archive naming Word's parts), but the archive is broken.
  const fake = Buffer.concat([
    Buffer.from("504b0304", "hex"),
    Buffer.from("[Content_Types].xml word/document.xml, then nothing valid"),
  ]);
  await assert.rejects(parse(fake), refusedWith(/could not read/i));
});
