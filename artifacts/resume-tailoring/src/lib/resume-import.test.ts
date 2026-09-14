import assert from "node:assert/strict";
import test from "node:test";
import {
  importResumeFile,
  MAX_RESUME_FILE_BYTES,
  ResumeImportError,
} from "./resume-import";

function file(name: string, contents: Uint8Array, type = "") {
  return {
    name,
    type,
    size: contents.byteLength,
    arrayBuffer: async () => contents.buffer,
  };
}

function textPdf(text: string): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length + 31} >>\nstream\nBT /F1 12 Tf 72 720 Td (${text}) Tj ET\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${
    objects.length + 1
  } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

test("imports and normalizes UTF-8 plain text without sending file bytes elsewhere", async () => {
  const imported = await importResumeFile(
    file(
      "resume.txt",
      new TextEncoder().encode("  Alex Candidate\r\n\r\n\r\nEngineer  "),
      "text/plain",
    ),
  );

  assert.deepEqual(imported, {
    rawText: "Alex Candidate\n\nEngineer",
    source: "upload",
    format: "text",
  });
});

test("rejects cancellation, unsupported files, invalid UTF-8, empty files, and oversized files", async () => {
  await assert.rejects(
    () => importResumeFile(undefined),
    (error: unknown) =>
      error instanceof ResumeImportError && error.code === "cancelled",
  );
  await assert.rejects(
    () => importResumeFile(file("resume.docx", new Uint8Array([1, 2, 3]))),
    /plain-text .txt file/,
  );
  await assert.rejects(
    () =>
      importResumeFile(
        file("resume.txt", new Uint8Array([0xc3, 0x28]), "text/plain"),
      ),
    /valid UTF-8/,
  );
  await assert.rejects(
    () => importResumeFile(file("resume.txt", new Uint8Array(), "text/plain")),
    /empty/,
  );
  await assert.rejects(
    () =>
      importResumeFile({
        ...file("resume.txt", new Uint8Array(), "text/plain"),
        size: MAX_RESUME_FILE_BYTES + 1,
      }),
    /too large/,
  );
});

test("rejects malformed and scanned PDFs with actionable messages", async () => {
  await assert.rejects(
    () => importResumeFile(file("resume.pdf", new TextEncoder().encode("no pdf"))),
    /not a readable PDF/,
  );
  await assert.rejects(
    () => importResumeFile(file("resume.pdf", textPdf(""), "application/pdf")),
    /Scanned PDFs are not supported/,
  );
});

test("extracts editable text from a text-based PDF", async () => {
  const imported = await importResumeFile(
    file("resume.pdf", textPdf("Alex Candidate"), "application/pdf"),
  );

  assert.equal(imported.rawText, "Alex Candidate");
  assert.equal(imported.source, "upload");
  assert.equal(imported.format, "pdf");
});

test("imports supported HTML with safe rich content and visible text", async () => {
  const imported = await importResumeFile(
    file(
      "resume.html",
      new TextEncoder().encode(
        '<h1>Alex Candidate</h1><p><strong>Engineer</strong> · <a href="https://example.com">portfolio</a></p><script>alert(1)</script>',
      ),
      "text/html",
    ),
  );

  assert.equal(imported.format, "html");
  assert.equal(
    imported.rawText,
    "Alex Candidate\nEngineer · portfolio (https://example.com)",
  );
  assert.match(imported.richText ?? "", /draftline-rich-document:v1/);
  assert.doesNotMatch(imported.richText ?? "", /script|alert/);
});