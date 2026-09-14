import {
  MAX_RESUME_TEXT_LENGTH,
  ResumeTextSchema,
  normalizeResumeText,
  type ResumeSource,
} from "@workspace/api-zod";
import {
  richDocumentToPlainText,
  serializeRichDocument,
} from "@/lib/rich-document";

export const MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_RESUME_PDF_PAGES = 100;

export type ResumeImportFormat = "text" | "pdf" | "html";

export type ResumeImportErrorCode =
  | "cancelled"
  | "unsupported"
  | "oversized"
  | "encoding"
  | "empty"
  | "unreadable";

export class ResumeImportError extends Error {
  readonly code: ResumeImportErrorCode;

  constructor(code: ResumeImportErrorCode, message: string) {
    super(message);
    this.name = "ResumeImportError";
    this.code = code;
  }
}

export type ResumeImportFile = Pick<
  File,
  "name" | "type" | "size" | "arrayBuffer"
>;

export interface ImportedResume {
  rawText: string;
  richText?: string;
  source: ResumeSource;
  format: ResumeImportFormat;
}

function extensionOf(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".");
  return lastDot === -1 ? "" : fileName.slice(lastDot).toLowerCase();
}

function fileFormat(file: ResumeImportFile): ResumeImportFormat | undefined {
  const extension = extensionOf(file.name);
  if (file.type === "application/pdf" || extension === ".pdf") return "pdf";
  if (file.type === "text/plain" || extension === ".txt") return "text";
  if (
    file.type === "text/html" ||
    extension === ".html" ||
    extension === ".htm"
  )
    return "html";
  return undefined;
}

function validateFile(file: ResumeImportFile): ResumeImportFormat {
  const format = fileFormat(file);
  if (!format) {
    throw new ResumeImportError(
      "unsupported",
      "Choose a plain-text .txt file, formatted .html file, or text-based .pdf file.",
    );
  }
  if (!Number.isFinite(file.size) || file.size > MAX_RESUME_FILE_BYTES) {
    throw new ResumeImportError(
      "oversized",
      `This file is too large. Choose a file smaller than ${Math.floor(
        MAX_RESUME_FILE_BYTES / 1024 / 1024,
      )} MB.`,
    );
  }
  return format;
}

function validateResumeText(text: string, format: ResumeImportFormat): string {
  const normalized = normalizeResumeText(text);
  if (!normalized) {
    throw new ResumeImportError(
      "empty",
      format === "pdf"
        ? "This PDF has no selectable text. Scanned PDFs are not supported; choose a text-based PDF or paste the resume instead."
        : format === "html"
          ? "This HTML file has no readable text. Choose a file that contains resume content."
        : "This text file is empty. Choose a file that contains resume text.",
    );
  }
  if (normalized.length > MAX_RESUME_TEXT_LENGTH) {
    throw new ResumeImportError(
      "oversized",
      `The extracted resume is too long. Keep it under ${MAX_RESUME_TEXT_LENGTH.toLocaleString()} characters.`,
    );
  }

  const parsed = ResumeTextSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new ResumeImportError(
      "unreadable",
      "The imported file did not contain readable resume text.",
    );
  }
  return parsed.data;
}

async function readTextFile(file: ResumeImportFile): Promise<string> {
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw new ResumeImportError(
      "encoding",
      "This text file is not valid UTF-8. Save it as UTF-8 plain text and try again.",
    );
  }

  if (decoded.includes("\u0000")) {
    throw new ResumeImportError(
      "encoding",
      "This file contains binary data. Choose a UTF-8 plain-text file instead.",
    );
  }
  return decoded;
}

async function readHtmlFile(file: ResumeImportFile): Promise<string> {
  const html = await readTextFile(file);
  const richText = serializeRichDocument(html);
  const visibleText = richDocumentToPlainText(richText);
  if (!visibleText) {
    throw new ResumeImportError(
      "empty",
      "This HTML file has no readable text. Choose a file that contains resume content.",
    );
  }
  return richText;
}

function pageText(items: unknown[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let currentY: number | undefined;

  for (const value of items) {
    if (!value || typeof value !== "object" || !("str" in value)) continue;
    const item = value as {
      str?: unknown;
      transform?: unknown;
      hasEOL?: unknown;
    };
    if (typeof item.str !== "string" || !item.str) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const y = typeof transform[5] === "number" ? transform[5] : undefined;
    const startsNewLine =
      currentLine &&
      ((typeof y === "number" &&
        typeof currentY === "number" &&
        Math.abs(y - currentY) > 2) ||
        item.hasEOL === true);

    if (startsNewLine) {
      lines.push(currentLine);
      currentLine = "";
    }
    if (currentLine && !currentLine.endsWith(" ")) currentLine += " ";
    currentLine += item.str;
    if (typeof y === "number") currentY = y;
  }
  if (currentLine) lines.push(currentLine);
  return lines.join("\n");
}

async function readPdfFile(file: ResumeImportFile): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = new TextDecoder("latin1").decode(bytes.slice(0, 5));
  if (header !== "%PDF-") {
    throw new ResumeImportError(
      "unreadable",
      "This file is not a readable PDF. Choose a valid text-based PDF or paste the resume instead.",
    );
  }

  try {
    const { getDocument } =
      typeof window === "undefined"
        ? await import("pdfjs-dist/legacy/build/pdf.mjs")
        : await import("./pdfjs-browser");
    const loadingTask = getDocument({
      data: bytes,
      isEvalSupported: false,
      useSystemFonts: false,
    });
    const pdf = await loadingTask.promise;
    try {
      if (pdf.numPages > MAX_RESUME_PDF_PAGES) {
        throw new ResumeImportError(
          "oversized",
          `This PDF has too many pages. Choose a document with ${MAX_RESUME_PDF_PAGES} pages or fewer.`,
        );
      }

      const pages: string[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const text = pageText(content.items);
        if (text) pages.push(text);
      }
      return pages.join("\n\n");
    } finally {
      await pdf.destroy().catch(() => undefined);
    }
  } catch (caught) {
    if (caught instanceof ResumeImportError) throw caught;
    throw new ResumeImportError(
      "unreadable",
      "This PDF could not be read. Make sure it is a valid text-based PDF, not a scanned document.",
    );
  }
}

export async function importResumeFile(
  file: ResumeImportFile | null | undefined,
): Promise<ImportedResume> {
  if (!file) {
    throw new ResumeImportError(
      "cancelled",
      "No file was selected. Choose a .txt or text-based .pdf file to import.",
    );
  }

  const format = validateFile(file);
  if (format === "html") {
    const richText = await readHtmlFile(file);
    return {
      rawText: validateResumeText(
        richDocumentToPlainText(richText),
        format,
      ),
      richText,
      source: "upload",
      format,
    };
  }
  const text = format === "text" ? await readTextFile(file) : await readPdfFile(file);
  return {
    rawText: validateResumeText(text, format),
    source: "upload",
    format,
  };
}