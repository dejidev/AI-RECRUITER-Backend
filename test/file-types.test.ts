import assert from "node:assert/strict";
import { test } from "node:test";
import { detectFileType } from "../src/lib/file-types.js";
import { makeDocx } from "./make-docx.js";
import { makePdf } from "./make-pdf.js";

// Recognising files by their contents. No database. makeDocx builds a genuine Word file;
// the other samples only copy the parts the check looks at.

const ZIP = Buffer.from("504b0304", "hex");
const OLE2 = Buffer.from("d0cf11e0a1b11ae1", "hex");
const zipWith = (...entries: string[]) => Buffer.concat([ZIP, Buffer.from(entries.join("\0"))]);
const ole2With = (stream: string) => Buffer.concat([OLE2, Buffer.alloc(32), Buffer.from(stream, "utf16le")]);

test("recognises PDF, DOCX and DOC by their contents", () => {
  assert.equal(detectFileType(Buffer.from(makePdf(["Ada Obi"]))), "pdf");
  assert.equal(detectFileType(makeDocx(["Ada Obi"])), "docx");
  assert.equal(detectFileType(zipWith("[Content_Types].xml", "_rels/.rels", "word/document.xml")), "docx");
  assert.equal(detectFileType(ole2With("WordDocument")), "doc");
});

test("refuses other ZIP files, including Excel and PowerPoint", () => {
  assert.equal(detectFileType(zipWith("photos/1.jpg", "photos/2.jpg")), null, "a plain ZIP");
  assert.equal(detectFileType(zipWith("[Content_Types].xml", "xl/workbook.xml")), null, "an XLSX");
  assert.equal(detectFileType(zipWith("[Content_Types].xml", "ppt/presentation.xml")), null, "a PPTX");
});

test("refuses old Excel and PowerPoint files, which share Word's container", () => {
  assert.equal(detectFileType(ole2With("Workbook")), null, "an XLS");
  assert.equal(detectFileType(ole2With("PowerPoint Document")), null, "a PPT");
  assert.equal(detectFileType(Buffer.concat([OLE2, Buffer.from("WordDocument")])), null, "the name must be UTF-16");
});

test("refuses anything else, whatever it is named", () => {
  for (const sample of ["", "hello", "%PD", "PK", "<html><body>%PDF-1.4</body></html>"]) {
    assert.equal(detectFileType(Buffer.from(sample)), null, JSON.stringify(sample));
  }
  assert.equal(detectFileType(Buffer.from("89504e47", "hex")), null, "the start of a PNG");
});

test("recognises PNG, JPEG and WebP images, for logos", () => {
  assert.equal(detectFileType(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(16)])), "png");
  assert.equal(detectFileType(Buffer.concat([Buffer.from("ffd8ffe0", "hex"), Buffer.alloc(16)])), "jpeg");
  assert.equal(detectFileType(Buffer.from("RIFF\x10\0\0\0WEBPVP8 ", "latin1")), "webp");
  assert.equal(detectFileType(Buffer.from("RIFF\x10\0\0\0WAVEfmt ", "latin1")), null, "other RIFF files, such as WAV");
  assert.equal(detectFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null, "SVG");
});
