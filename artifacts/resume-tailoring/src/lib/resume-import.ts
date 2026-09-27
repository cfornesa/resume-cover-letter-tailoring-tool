import {
  MAX_RESUME_TEXT_LENGTH,
  ResumeTextSchema,
  normalizeResumeText,
  type ResumeSource,
} from "@workspace/api-zod";
import {
  richDocumentToPlainText,
  richDocumentToEditorHtml,
  serializeRichDocument,
} from "@/lib/rich-document";

export const MAX_RESUME_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_RESUME_PDF_PAGES = 100;
const MAX_DOCX_ENTRIES = 256;
const MAX_DOCX_XML_BYTES = 2 * 1024 * 1024;

export type ResumeImportFormat = "text" | "pdf" | "html" | "docx";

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

export function resumeImportSuccessMessage(
  format: ResumeImportFormat,
  options: { hasEditableLinks?: boolean } = {},
): string {
  switch (format) {
    case "pdf":
      return options.hasEditableLinks
        ? "PDF text imported and saved locally. Formatting is not retained; approved clickable links are retained when their visible labels can be mapped safely."
        : "PDF text imported and saved locally. Formatting and clickable links are not retained; choose DOCX to keep editable links.";
    case "html":
      return "Formatted HTML imported and saved locally.";
    case "docx":
      return "Formatted DOCX imported and saved locally.";
    case "text":
      return "Text file imported and saved locally.";
  }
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
  if (
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    extension === ".docx"
  )
    return "docx";
  return undefined;
}

function validateFile(file: ResumeImportFile): ResumeImportFormat {
  const format = fileFormat(file);
  if (!format) {
    throw new ResumeImportError(
      "unsupported",
      "Choose a plain-text .txt file, formatted .html or editable .docx file, or text-based .pdf file.",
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
          : format === "docx"
            ? "This DOCX has no readable editable text. Scanned or image-only DOCX files are not supported; choose an editable DOCX or paste the resume instead."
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
  const richText = serializeRichDocument(html, { provenance: "imported" });
  const visibleText = richDocumentToPlainText(
    serializeRichDocument(
      richDocumentToEditorHtml(richText, { splitParagraphBreaks: true }),
      { provenance: "imported" },
    ),
  );
  if (!visibleText) {
    throw new ResumeImportError(
      "empty",
      "This HTML file has no readable text. Choose a file that contains resume content.",
    );
  }
  return richText;
}

type XmlNode = {
  name: string;
  attributes: Record<string, string>;
  children: Array<XmlNode | string>;
};

function xmlLocalName(name: string): string {
  const separator = name.lastIndexOf(":");
  return (separator === -1 ? name : name.slice(separator + 1)).toLowerCase();
}

function decodeXml(value: string): string {
  return value.replace(
    /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (entity, value: string) => {
      const named: Record<string, string> = {
        amp: "&",
        lt: "<",
        gt: ">",
        quot: '"',
        apos: "'",
      };
      const lower = value.toLowerCase();
      if (lower in named) return named[lower];
      const code = lower.startsWith("#x")
        ? Number.parseInt(value.slice(2), 16)
        : Number.parseInt(value.slice(1), 10);
      return Number.isSafeInteger(code) && code > 0
        ? String.fromCodePoint(code)
        : entity;
    },
  );
}

function parseXml(value: string, label: string): XmlNode {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(value)) {
    throw new Error(`${label} uses unsupported XML declarations`);
  }

  const root: XmlNode = { name: "#root", attributes: {}, children: [] };
  const stack = [root];
  const tokenPattern =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>|[^<]+/g;
  let cursor = 0;
  for (const match of value.matchAll(tokenPattern)) {
    if (match.index !== cursor && value.slice(cursor, match.index).trim()) {
      throw new Error(`${label} is malformed`);
    }
    cursor = (match.index ?? cursor) + match[0].length;
    const token = match[0];
    if (token.startsWith("<!--")) continue;
    if (token.startsWith("<![CDATA[")) {
      stack[stack.length - 1].children.push(token.slice(9, -3));
      continue;
    }
    if (!token.startsWith("<")) {
      stack[stack.length - 1].children.push(decodeXml(token));
      continue;
    }
    if (/^<\?/.test(token)) continue;
    if (/^<\//.test(token)) {
      const closing = token.match(/^<\s*\/\s*([a-z0-9_.:-]+)\s*>$/i);
      if (!closing || stack.length === 1) {
        throw new Error(`${label} has an invalid closing tag`);
      }
      const node = stack.pop()!;
      if (node.name !== closing[1].toLowerCase()) {
        throw new Error(`${label} has mismatched tags`);
      }
      continue;
    }

    const opening = token.match(
      /^<\s*([a-z_][a-z0-9_.:-]*)([\s\S]*?)(\/?)\s*>$/i,
    );
    if (!opening) throw new Error(`${label} has an invalid tag`);
    const attributes: Record<string, string> = {};
    for (const attribute of opening[2].matchAll(
      /([a-z_][a-z0-9_.:-]*)\s*=\s*(['"])(.*?)\2/gi,
    )) {
      attributes[attribute[1].toLowerCase()] = decodeXml(attribute[3]);
    }
    const node: XmlNode = {
      name: opening[1].toLowerCase(),
      attributes,
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    if (!opening[3]) stack.push(node);
  }
  if (cursor !== value.length && value.slice(cursor).trim()) {
    throw new Error(`${label} is malformed`);
  }
  if (stack.length !== 1) throw new Error(`${label} has unclosed tags`);
  return root;
}

function xmlAttribute(node: XmlNode, name: string): string | undefined {
  const expected = name.toLowerCase();
  for (const [key, value] of Object.entries(node.attributes)) {
    if (key === expected || xmlLocalName(key) === expected) return value;
  }
  return undefined;
}

function childNodes(node: XmlNode, name: string): XmlNode[] {
  const expected = name.toLowerCase();
  return node.children.filter(
    (child): child is XmlNode =>
      typeof child !== "string" && xmlLocalName(child.name) === expected,
  );
}

function firstChild(node: XmlNode, name: string): XmlNode | undefined {
  return childNodes(node, name)[0];
}

function textChildren(node: XmlNode): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : ""))
    .join("");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeDocxHref(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || /[\u0000-\u001f\u007f]/.test(normalized)) return undefined;
  if (!/^(?:https?:\/\/|mailto:)/i.test(normalized)) return undefined;
  try {
    const url = new URL(normalized);
    return url.protocol === "http:" ||
      url.protocol === "https:" ||
      url.protocol === "mailto:"
      ? normalized
      : undefined;
  } catch {
    return undefined;
  }
}

function docxToggleEnabled(node: XmlNode | undefined): boolean {
  if (!node) return false;
  const value = xmlAttribute(node, "val")?.trim().toLowerCase();
  return (
    value !== "0" && value !== "false" && value !== "off" && value !== "none"
  );
}

type DocxListLevel = {
  ordered: boolean;
  start?: number;
};

type DocxNumbering = Map<number, Map<number, DocxListLevel>>;

function parseDocxNumbering(value: string): DocxNumbering {
  const root = parseXml(value, "DOCX numbering");
  const numbering = firstChild(root, "numbering");
  if (!numbering) throw new Error("DOCX is missing its numbering root");
  const abstractDefinitions = new Map<number, Map<number, DocxListLevel>>();

  for (const abstract of childNodes(numbering, "abstractNum")) {
    const abstractId = Number(xmlAttribute(abstract, "abstractNumId"));
    if (!Number.isSafeInteger(abstractId)) {
      throw new Error("DOCX numbering has an invalid abstract list");
    }
    const levels = new Map<number, DocxListLevel>();
    for (const level of childNodes(abstract, "lvl")) {
      const ilvl = Number(xmlAttribute(level, "ilvl"));
      const numberFormat = firstChild(level, "numFmt");
      const format = xmlAttribute(numberFormat ?? level, "val");
      const startValue = Number(
        xmlAttribute(firstChild(level, "start") ?? level, "val"),
      );
      if (
        !Number.isSafeInteger(ilvl) ||
        ilvl < 0 ||
        (format !== "bullet" && format !== "decimal")
      ) {
        throw new Error("DOCX contains an unsupported list format");
      }
      levels.set(ilvl, {
        ordered: format === "decimal",
        start:
          Number.isSafeInteger(startValue) && startValue > 0
            ? startValue
            : undefined,
      });
    }
    abstractDefinitions.set(abstractId, levels);
  }

  const definitions = new Map<number, Map<number, DocxListLevel>>();
  for (const definition of childNodes(numbering, "num")) {
    const numId = Number(xmlAttribute(definition, "numId"));
    const abstractId = Number(
      xmlAttribute(
        firstChild(definition, "abstractNumId") ?? definition,
        "val",
      ),
    );
    const levels = abstractDefinitions.get(abstractId);
    if (!Number.isSafeInteger(numId) || !levels) {
      throw new Error("DOCX contains an invalid list reference");
    }
    definitions.set(numId, levels);
  }
  return definitions;
}

type DocxStyleDefinition = {
  type: string;
  basedOn?: string;
};

type DocxStyles = Map<string, DocxStyleDefinition>;

function parseDocxStyles(value: string): DocxStyles {
  const root = parseXml(value, "DOCX styles");
  const styles = firstChild(root, "styles");
  if (!styles) throw new Error("DOCX is missing its styles root");

  const definitions: DocxStyles = new Map();
  for (const style of childNodes(styles, "style")) {
    const styleId = xmlAttribute(style, "styleId")?.trim();
    const type = xmlAttribute(style, "type")?.trim().toLowerCase();
    if (!styleId || !type) {
      throw new Error("DOCX contains an invalid paragraph style");
    }
    if (definitions.has(styleId)) {
      throw new Error("DOCX contains ambiguous paragraph styles");
    }

    const basedOnNode = firstChild(style, "basedOn");
    const basedOn = basedOnNode
      ? xmlAttribute(basedOnNode, "val")?.trim()
      : undefined;
    if (basedOnNode && !basedOn) {
      throw new Error("DOCX contains an invalid paragraph style inheritance");
    }

    definitions.set(styleId, { type, basedOn });
  }
  return definitions;
}

function builtInHeadingLevel(styleId: string | undefined): number | undefined {
  const match = styleId?.trim().match(/^heading ?([1-6])$/i);
  return match ? Number(match[1]) : undefined;
}

function docxHeadingLevel(
  styleId: string | undefined,
  styles: DocxStyles | undefined,
): number | undefined {
  if (!styleId) return undefined;

  let current = styleId.trim();
  if (!current) return undefined;
  const visited = new Set<string>();

  while (true) {
    if (visited.has(current)) {
      throw new Error("DOCX contains ambiguous paragraph style inheritance");
    }
    visited.add(current);

    const definition = styles?.get(current);
    if (definition && definition.type !== "paragraph") {
      throw new Error("DOCX uses a non-paragraph style for a paragraph");
    }

    const headingLevel = builtInHeadingLevel(current);
    if (headingLevel !== undefined) return headingLevel;
    if (!definition?.basedOn) return undefined;
    current = definition.basedOn;
  }
}

type DocxZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  crc: number;
};

function uint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function uint16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minimum = Math.max(0, bytes.length - 65_557);
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (
      bytes[offset] === 0x50 &&
      bytes[offset + 1] === 0x4b &&
      bytes[offset + 2] === 0x05 &&
      bytes[offset + 3] === 0x06
    ) {
      return offset;
    }
  }
  return -1;
}

function decodeZipName(bytes: Uint8Array, utf8: boolean): string {
  try {
    return new TextDecoder(utf8 ? "utf-8" : "latin1", {
      fatal: true,
    }).decode(bytes);
  } catch {
    throw new Error("DOCX archive contains an invalid file name");
  }
}

function parseDocxZip(bytes: Uint8Array): DocxZipEntry[] {
  const endOffset = findEndOfCentralDirectory(bytes);
  if (endOffset < 0) throw new Error("DOCX is not a valid ZIP archive");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    uint16(view, endOffset + 4) !== 0 ||
    uint16(view, endOffset + 6) !== 0 ||
    uint16(view, endOffset + 8) !== uint16(view, endOffset + 10) ||
    uint16(view, endOffset + 8) === 0xffff
  ) {
    throw new Error("DOCX uses unsupported ZIP extensions");
  }
  const count = uint16(view, endOffset + 10);
  const centralSize = uint32(view, endOffset + 12);
  const centralOffset = uint32(view, endOffset + 16);
  if (
    count > MAX_DOCX_ENTRIES ||
    centralSize > MAX_DOCX_XML_BYTES ||
    centralOffset > bytes.length ||
    centralSize > bytes.length - centralOffset ||
    centralOffset + centralSize > endOffset
  ) {
    throw new Error("DOCX archive is outside the supported limits");
  }

  const entries: DocxZipEntry[] = [];
  let cursor = centralOffset;
  const names = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    if (
      cursor + 46 > centralOffset + centralSize ||
      uint32(view, cursor) !== 0x02014b50
    ) {
      throw new Error("DOCX archive has a malformed directory");
    }
    const flags = uint16(view, cursor + 8);
    const method = uint16(view, cursor + 10);
    const crc = uint32(view, cursor + 16);
    const compressedSize = uint32(view, cursor + 20);
    const uncompressedSize = uint32(view, cursor + 24);
    const nameLength = uint16(view, cursor + 28);
    const extraLength = uint16(view, cursor + 30);
    const commentLength = uint16(view, cursor + 32);
    const localOffset = uint32(view, cursor + 42);
    const nameStart = cursor + 46;
    const nextCursor = nameStart + nameLength + extraLength + commentLength;
    if (nextCursor > centralOffset + centralSize) {
      throw new Error("DOCX archive has a truncated directory entry");
    }
    const name = decodeZipName(
      bytes.slice(nameStart, nameStart + nameLength),
      Boolean(flags & 0x800),
    );
    if (
      !name ||
      names.has(name) ||
      (flags & 0x1) !== 0 ||
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      (method !== 0 && method !== 8)
    ) {
      throw new Error("DOCX uses unsupported or malformed ZIP content");
    }
    names.add(name);
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
      crc,
    });
    cursor = nextCursor;
  }
  return entries;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > MAX_DOCX_XML_BYTES) {
        await reader.cancel();
        throw new Error("DOCX content exceeds the supported size");
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function inflateDocxEntry(
  bytes: Uint8Array,
  entry: DocxZipEntry,
): Promise<Uint8Array> {
  if (entry.uncompressedSize > MAX_DOCX_XML_BYTES) {
    throw new Error("DOCX content exceeds the supported size");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    entry.localOffset > bytes.length ||
    entry.localOffset + 30 > bytes.length ||
    uint32(view, entry.localOffset) !== 0x04034b50
  ) {
    throw new Error("DOCX archive has an invalid local entry");
  }
  const nameLength = uint16(view, entry.localOffset + 26);
  const extraLength = uint16(view, entry.localOffset + 28);
  const dataOffset = entry.localOffset + 30 + nameLength + extraLength;
  if (
    dataOffset > bytes.length ||
    entry.compressedSize > bytes.length - dataOffset
  ) {
    throw new Error("DOCX archive has truncated content");
  }
  const compressed = bytes.slice(dataOffset, dataOffset + entry.compressedSize);
  let result: Uint8Array;
  if (entry.method === 0) {
    result = compressed;
  } else {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("DOCX compression is not supported in this browser");
    }
    const stream = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    result = await readBoundedStream(stream);
  }
  if (
    result.byteLength !== entry.uncompressedSize ||
    result.byteLength > MAX_DOCX_XML_BYTES ||
    crc32(result) !== entry.crc
  ) {
    throw new Error("DOCX content failed ZIP integrity checks");
  }
  return result;
}

function docxRunHtml(run: XmlNode, href: string | undefined): string {
  const properties = firstChild(run, "rPr");
  const bold = docxToggleEnabled(properties && firstChild(properties, "b"));
  const italic = docxToggleEnabled(properties && firstChild(properties, "i"));
  const strike = docxToggleEnabled(
    properties && firstChild(properties, "strike"),
  );
  const parts: string[] = [];
  for (const child of run.children) {
    if (typeof child === "string") continue;
    const name = xmlLocalName(child.name);
    if (name === "t") {
      parts.push(escapeHtml(textChildren(child)));
    } else if (name === "tab") {
      parts.push(" ");
    } else if (name === "br" || name === "cr") {
      parts.push("<br>");
    }
  }
  let html = parts.join("");
  if (!html) return "";
  if (href) html = `<a href="${escapeHtml(href)}">${html}</a>`;
  if (strike) html = `<s>${html}</s>`;
  if (italic) html = `<em>${html}</em>`;
  if (bold) html = `<strong>${html}</strong>`;
  return html;
}

type DocxParagraphBlock = {
  html: string;
  list?: { level: number; ordered: boolean; start?: number };
};

function docxParagraphHtml(
  paragraph: XmlNode,
  relationships: Map<string, string>,
  numbering: DocxNumbering,
  styles: DocxStyles | undefined,
): DocxParagraphBlock | undefined {
  const properties = firstChild(paragraph, "pPr");
  const style = xmlAttribute(
    firstChild(properties ?? paragraph, "pStyle") ?? paragraph,
    "val",
  );
  const headingLevel = docxHeadingLevel(style, styles);
  const numProperties = firstChild(properties ?? paragraph, "numPr");
  const numId = Number(
    xmlAttribute(
      firstChild(numProperties ?? paragraph, "numId") ?? paragraph,
      "val",
    ),
  );
  const level = Number(
    xmlAttribute(
      firstChild(numProperties ?? paragraph, "ilvl") ?? paragraph,
      "val",
    ),
  );
  let list: DocxParagraphBlock["list"];
  if (numProperties) {
    const definition = numbering.get(numId);
    const listLevel = definition?.get(level);
    if (
      !definition ||
      !listLevel ||
      !Number.isSafeInteger(level) ||
      level < 0
    ) {
      throw new Error("DOCX contains an unsupported list reference");
    }
    list = { level, ...listLevel };
  }

  const chunks: string[] = [];
  const collect = (node: XmlNode, href: string | undefined): void => {
    const name = xmlLocalName(node.name);
    if (name === "del") return;
    if (name === "hyperlink") {
      const relationshipId =
        xmlAttribute(node, "id") ?? xmlAttribute(node, "r:id");
      const linkedHref = safeDocxHref(
        relationshipId ? relationships.get(relationshipId) : undefined,
      );
      for (const child of node.children) {
        if (typeof child !== "string") collect(child, linkedHref);
      }
      return;
    }
    if (name === "r") {
      chunks.push(docxRunHtml(node, href));
      return;
    }
    if (name === "ins" || name === "smarttag" || name === "customxml") {
      for (const child of node.children) {
        if (typeof child !== "string") collect(child, href);
      }
    }
  };
  for (const child of paragraph.children) {
    if (typeof child !== "string") collect(child, undefined);
  }
  const html = chunks.join("");
  if (!html) return { html: "" };
  if (headingLevel !== undefined) {
    return {
      html: `<h${headingLevel}>${html}</h${headingLevel}>`,
    };
  }
  return { html, list };
}

function docxParagraphs(node: XmlNode): XmlNode[] {
  const paragraphs: XmlNode[] = [];
  const visit = (current: XmlNode): void => {
    if (xmlLocalName(current.name) === "p") {
      paragraphs.push(current);
      return;
    }
    for (const child of current.children) {
      if (typeof child !== "string") visit(child);
    }
  };
  visit(node);
  return paragraphs;
}

function docxBlocksToHtml(blocks: DocxParagraphBlock[]): string {
  const result: string[] = [];
  let listLevels: Array<{ ordered: boolean }> = [];
  const closeLists = (toLevel = -1): void => {
    for (let level = listLevels.length - 1; level > toLevel; level -= 1) {
      result.push("</li></ul>");
    }
    listLevels = listLevels.slice(0, toLevel + 1);
  };

  for (const block of blocks) {
    if (!block.list) {
      closeLists();
      result.push(
        block.html.startsWith("<h") ? block.html : `<p>${block.html}</p>`,
      );
      continue;
    }
    const html = block.html.replace(/\s+$/, "");
    const { level, ordered, start } = block.list;
    if (
      !listLevels.length ||
      (level === 0 && listLevels[0].ordered !== ordered)
    ) {
      closeLists();
      result.push(
        `<${ordered ? "ol" : "ul"}${start ? ` start="${start}"` : ""}>`,
      );
      result.push(`<li>${html}`);
      listLevels = [{ ordered }];
      continue;
    }
    if (level >= listLevels.length) {
      while (listLevels.length <= level) {
        const nested =
          listLevels.length === level ? ordered : listLevels.at(-1)!.ordered;
        result.push(`<${nested ? "ol" : "ul"}><li>`);
        listLevels.push({ ordered: nested });
      }
      result.push(html);
      continue;
    }
    if (listLevels[level].ordered !== ordered) {
      closeLists();
      result.push(
        `<${ordered ? "ol" : "ul"}${start ? ` start="${start}"` : ""}><li>${html}`,
      );
      listLevels = [{ ordered }];
      continue;
    }
    closeLists(level);
    result.push("</li>");
    result.push(`<li>${html}`);
  }
  closeLists();
  return result.join("");
}

function skippedPdfLines(previousY: number | undefined, nextY: number | undefined): number {
  if (typeof previousY !== "number" || typeof nextY !== "number") return 0;
  return Math.max(0, Math.round(Math.abs(previousY - nextY) / 14) - 1);
}

async function readDocxFile(file: ResumeImportFile): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const entries = parseDocxZip(bytes);
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    const documentEntry = byName.get("word/document.xml");
    if (!documentEntry) throw new Error("DOCX is missing its main document");
    const documentXml = new TextDecoder("utf-8", { fatal: true }).decode(
      await inflateDocxEntry(bytes, documentEntry),
    );
    const root = parseXml(documentXml, "DOCX document");
    const document = firstChild(root, "document");
    const body = document && firstChild(document, "body");
    if (!body) throw new Error("DOCX is missing its document body");

    const relationships = new Map<string, string>();
    const relationshipEntry = byName.get("word/_rels/document.xml.rels");
    if (relationshipEntry) {
      const relationshipXml = new TextDecoder("utf-8", { fatal: true }).decode(
        await inflateDocxEntry(bytes, relationshipEntry),
      );
      const relationshipRoot = parseXml(relationshipXml, "DOCX relationships");
      for (const relationship of childNodes(
        firstChild(relationshipRoot, "relationships") ?? relationshipRoot,
        "relationship",
      )) {
        const id = xmlAttribute(relationship, "id");
        const type = xmlAttribute(relationship, "type");
        const targetMode = xmlAttribute(relationship, "targetMode");
        const target = xmlAttribute(relationship, "target");
        if (
          id &&
          type?.toLowerCase().endsWith("/hyperlink") &&
          targetMode?.toLowerCase() === "external" &&
          target
        ) {
          relationships.set(id, target);
        }
      }
    }

    const numbering: DocxNumbering = new Map();
    const numberingEntry = byName.get("word/numbering.xml");
    if (numberingEntry) {
      const numberingXml = new TextDecoder("utf-8", { fatal: true }).decode(
        await inflateDocxEntry(bytes, numberingEntry),
      );
      for (const [id, levels] of parseDocxNumbering(numberingXml)) {
        numbering.set(id, levels);
      }
    }

    let styles: DocxStyles | undefined;
    const stylesEntry = byName.get("word/styles.xml");
    if (stylesEntry) {
      const stylesXml = new TextDecoder("utf-8", { fatal: true }).decode(
        await inflateDocxEntry(bytes, stylesEntry),
      );
      styles = parseDocxStyles(stylesXml);
    }

    const blocks = docxParagraphs(body)
      .map((paragraph) =>
        docxParagraphHtml(paragraph, relationships, numbering, styles),
      )
      .filter((block): block is DocxParagraphBlock => Boolean(block));
    if (!blocks.length) {
      throw new ResumeImportError(
        "empty",
        "This DOCX has no readable editable text. Scanned or image-only DOCX files are not supported; choose an editable DOCX or paste the resume instead.",
      );
    }
    return serializeRichDocument(docxBlocksToHtml(blocks), {
      provenance: "imported",
    });
  } catch (caught) {
    if (caught instanceof ResumeImportError) throw caught;
    throw new ResumeImportError(
      "unreadable",
      "This DOCX could not be read reliably. Use an editable DOCX with supported headings, emphasis, lists, and links, or paste the resume instead.",
    );
  }
}

type PdfTextPlacement = {
  index: number;
  text: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  y: number;
  hasEOL: boolean;
  href?: string;
  continuation?: boolean;
};

type PdfPageImport = {
  text: string;
  richText?: string;
};

type PdfRichPageImport = {
  richText: string;
  startsWithWrappedParagraph: boolean;
  endsWithWrappedParagraph: boolean;
};

function pageText(items: unknown[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let currentY: number | undefined;
  let currentLineEndsAtEol = false;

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
        currentLineEndsAtEol);

    if (startsNewLine) {
      const hasEarlierLines = lines.length > 0;
      lines.push(currentLine);
      if (hasEarlierLines) {
        for (
          let blankLine = skippedPdfLines(currentY, y);
          blankLine > 0;
          blankLine -= 1
        ) {
          lines.push("");
        }
      }
      currentLine = "";
      currentLineEndsAtEol = false;
    }
    if (currentLine && !currentLine.endsWith(" ")) currentLine += " ";
    currentLine += item.str;
    currentLineEndsAtEol = item.hasEOL === true;
    if (typeof y === "number") currentY = y;
  }
  if (currentLine) lines.push(currentLine);
  return lines.join("\n");
}

function escapePdfHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pdfTextPlacements(items: unknown[]): PdfTextPlacement[] {
  const placements: PdfTextPlacement[] = [];
  for (const [index, value] of items.entries()) {
    if (!value || typeof value !== "object" || !("str" in value)) continue;
    const item = value as {
      str?: unknown;
      transform?: unknown;
      width?: unknown;
      height?: unknown;
      hasEOL?: unknown;
    };
    if (
      typeof item.str !== "string" ||
      !item.str ||
      !Array.isArray(item.transform) ||
      typeof item.transform[4] !== "number" ||
      typeof item.transform[5] !== "number" ||
      typeof item.width !== "number" ||
      typeof item.height !== "number" ||
      !Number.isFinite(item.transform[4]) ||
      !Number.isFinite(item.transform[5]) ||
      !Number.isFinite(item.width) ||
      !Number.isFinite(item.height)
    ) {
      continue;
    }
    const x = item.transform[4];
    const y = item.transform[5];
    const width = Math.abs(item.width);
    const height = Math.abs(item.height);
    if (!width || !height) continue;
    placements.push({
      index,
      text: item.str,
      x1: x,
      y1: y,
      x2: x + width,
      y2: y + height,
      y,
      hasEOL: item.hasEOL === true,
    });
  }
  return placements;
}

function firstPdfVisualLineLength(placements: PdfTextPlacement[]): number {
  const firstPlacement = placements[0];
  if (!firstPlacement) return 0;

  let length = 0;
  let previousPlacement: PdfTextPlacement | undefined;
  for (const placement of placements) {
    if (
      previousPlacement &&
      (Math.abs(placement.y - firstPlacement.y) > 2 ||
        previousPlacement.hasEOL)
    ) {
      break;
    }
    length += placement.text.length;
    previousPlacement = placement;
  }
  return length;
}

function rectanglesOverlap(
  left: Pick<PdfTextPlacement, "x1" | "y1" | "x2" | "y2">,
  right: number[],
): boolean {
  if (right.length !== 4 || !right.every(Number.isFinite)) return false;
  const [x1, y1, x2, y2] = right;
  return (
    Math.min(left.x2, Math.max(x1, x2)) >
      Math.max(left.x1, Math.min(x1, x2)) &&
    Math.min(left.y2, Math.max(y1, y2)) >
      Math.max(left.y1, Math.min(y1, y2))
  );
}

function pdfNumberArray(value: unknown): number[] | undefined {
  if (Array.isArray(value)) {
    return value.every(
      (entry) => typeof entry === "number" && Number.isFinite(entry),
    )
      ? value
      : undefined;
  }
  if (!ArrayBuffer.isView(value)) return undefined;
  const values = Array.from(value as unknown as ArrayLike<unknown>);
  return values.every(
    (entry) => typeof entry === "number" && Number.isFinite(entry),
  )
    ? (values as number[])
    : undefined;
}

function pdfLinkAreas(annotation: {
  rect?: unknown;
  quadPoints?: unknown;
}): number[][] {
  if (annotation.quadPoints !== undefined && annotation.quadPoints !== null) {
    const points = pdfNumberArray(annotation.quadPoints);
    if (!points || points.length < 8 || points.length % 8 !== 0) return [];

    const areas: number[][] = [];
    for (let index = 0; index < points.length; index += 8) {
      const xValues = [
        points[index],
        points[index + 2],
        points[index + 4],
        points[index + 6],
      ];
      const yValues = [
        points[index + 1],
        points[index + 3],
        points[index + 5],
        points[index + 7],
      ];
      const x1 = Math.min(...xValues);
      const y1 = Math.min(...yValues);
      const x2 = Math.max(...xValues);
      const y2 = Math.max(...yValues);
      if (x2 <= x1 || y2 <= y1) return [];
      areas.push([x1, y1, x2, y2]);
    }
    return areas;
  }

  return Array.isArray(annotation.rect) ? [annotation.rect as number[]] : [];
}

type PdfLinkRegion = {
  href: string;
  areas: number[][];
};

function splitPdfTextPlacement(
  placement: PdfTextPlacement,
  regions: PdfLinkRegion[],
): PdfTextPlacement[] {
  const characters = Array.from(placement.text);
  if (
    characters.length < 2 ||
    !regions.some((region) =>
      region.areas.some((area) => rectanglesOverlap(placement, area)),
    )
  ) {
    return [placement];
  }

  const width = placement.x2 - placement.x1;
  const segments: PdfTextPlacement[] = [];
  let segmentText = "";
  let segmentHref: string | undefined;
  let segmentStart = 0;

  const flushSegment = (end: number) => {
    if (!segmentText) return;
    const startRatio = segmentStart / characters.length;
    const endRatio = end / characters.length;
    segments.push({
      ...placement,
      text: segmentText,
      x1: placement.x1 + width * startRatio,
      x2: placement.x1 + width * endRatio,
      href: segmentHref,
      hasEOL: end === characters.length && placement.hasEOL,
      continuation: segments.length > 0,
    });
    segmentText = "";
  };

  const tokenRanges: Array<{
    start: number;
    end: number;
    whitespace: boolean;
  }> = [];
  let tokenStart = 0;
  let tokenWhitespace = /\s/.test(characters[0] ?? "");
  for (let index = 1; index <= characters.length; index += 1) {
    const whitespace =
      index < characters.length && /\s/.test(characters[index] ?? "");
    if (index === characters.length || whitespace !== tokenWhitespace) {
      tokenRanges.push({
        start: tokenStart,
        end: index,
        whitespace: tokenWhitespace,
      });
      tokenStart = index;
      tokenWhitespace = whitespace;
    }
  }

  for (const { start, end, whitespace } of tokenRanges) {
    const tokenBox = {
      ...placement,
      x1: placement.x1 + (width * start) / characters.length,
      x2: placement.x1 + (width * end) / characters.length,
    };
    const tokenWidth = tokenBox.x2 - tokenBox.x1;
    const hrefs = new Set(
      regions
        .filter((region) =>
          region.areas.some((area) => {
            if (!rectanglesOverlap(tokenBox, area)) return false;
            if (!whitespace) return true;
            const overlapStart = Math.max(tokenBox.x1, Math.min(area[0], area[2]));
            const overlapEnd = Math.min(tokenBox.x2, Math.max(area[0], area[2]));
            return overlapEnd - overlapStart >= tokenWidth * 0.8;
          }),
        )
        .map((region) => region.href),
    );
    const href = hrefs.size === 1 ? hrefs.values().next().value : undefined;
    if (segmentText && href !== segmentHref) {
      flushSegment(start);
      segmentStart = start;
    }
    if (!segmentText) {
      segmentHref = href;
      segmentStart = start;
    }
    segmentText += characters.slice(start, end).join("");
  }
  flushSegment(characters.length);
  return segments;
}

function pdfLinkHref(annotation: {
  url?: unknown;
  unsafeUrl?: unknown;
}): string | undefined {
  // Prefer pdf.js's original destination when available so safe links keep
  // their editable target. It still must pass strict protocol and character
  // checks; unsupported destinations simply remain plain text.
  const candidate =
    typeof annotation.unsafeUrl === "string"
      ? annotation.unsafeUrl
      : typeof annotation.url === "string"
        ? annotation.url
        : undefined;
  const normalized = candidate?.trim();
  if (
    !normalized ||
    /[\u0000-\u001f\u007f]/.test(normalized) ||
    !/^(?:https?:\/\/|mailto:)/i.test(normalized)
  ) {
    return undefined;
  }
  try {
    const url = new URL(normalized);
    if (
      url.protocol !== "http:" &&
      url.protocol !== "https:" &&
      url.protocol !== "mailto:"
    ) {
      throw new Error("unsupported protocol");
    }
  } catch {
    return undefined;
  }
  return normalized;
}

function pageRichText(
  items: unknown[],
  annotations: unknown[],
  options: {
    reconstructWrappedCoverLetterParagraph?: boolean;
    allowShortStartingWrappedParagraph?: boolean;
  } = {},
): PdfRichPageImport | undefined {
  const placements = pdfTextPlacements(items);
  const reconstructWrappedCoverLetterParagraph =
    options.reconstructWrappedCoverLetterParagraph ??
    (placements[0]?.text === "Cover Letter" &&
      placements.some((placement) => placement.text.length >= 80));
  const allowShortStartingWrappedParagraph =
    options.allowShortStartingWrappedParagraph ?? false;
  const linkRegions: PdfLinkRegion[] = [];

  for (const value of annotations) {
    if (!value || typeof value !== "object") continue;
    const annotation = value as {
      subtype?: unknown;
      rect?: unknown;
      quadPoints?: unknown;
      url?: unknown;
      unsafeUrl?: unknown;
    };
    if (annotation.subtype !== "Link") continue;
    const href = pdfLinkHref(annotation);
    if (!href) continue;
    const areas = pdfLinkAreas(annotation);
    if (!areas.length) continue;
    if (
      !placements.some(
        (placement) =>
          placement.text.trim() &&
          areas.some((area) => rectanglesOverlap(placement, area)),
      )
    )
      continue;
    linkRegions.push({ href, areas });
  }

  const linkedPlacements = placements.flatMap((placement) =>
    splitPdfTextPlacement(placement, linkRegions),
  );
  if (
    !reconstructWrappedCoverLetterParagraph &&
    (!linkRegions.length || !linkedPlacements.some((placement) => placement.href))
  ) {
    return undefined;
  }

  const lines: string[] = [];
  let currentLine: Array<{ text: string; href?: string }> = [];
  let currentParagraph: Array<Array<{ text: string; href?: string }>> = [];
  let currentY: number | undefined;
  let currentLineEndsAtEol = false;
  let firstParagraphCharacterCount: number | undefined;
  const renderLine = (line: Array<{ text: string; href?: string }>) =>
    line
      .map(({ text, href }) =>
        href
          ? `<a href="${escapePdfHtml(href)}">${escapePdfHtml(text)}</a>`
          : escapePdfHtml(text),
      )
      .join("");
  const flushLine = () => {
    if (!currentLine.length) return;
    if (reconstructWrappedCoverLetterParagraph) {
      currentParagraph.push(currentLine);
    } else {
      lines.push(`<p>${renderLine(currentLine)}</p>`);
    }
    currentLine = [];
  };
  const flushParagraph = () => {
    if (!currentParagraph.length) return;
    if (firstParagraphCharacterCount === undefined) {
      firstParagraphCharacterCount = currentParagraph.reduce(
        (total, line) =>
          total +
          line.reduce(
            (lineLength, part) => lineLength + part.text.length,
            0,
          ),
        0,
      );
    }
    lines.push(
      `<p>${currentParagraph.map((line) => renderLine(line)).join(" ")}</p>`,
    );
    currentParagraph = [];
  };

  for (const placement of linkedPlacements) {
    const startsNewLine =
      currentLine.length > 0 &&
      ((typeof currentY === "number" &&
        Math.abs(placement.y - currentY) > 2) ||
        currentLineEndsAtEol);
    if (startsNewLine) {
      flushLine();
      const previousVisualLine =
        currentParagraph[currentParagraph.length - 1];
      const previousVisualLineLength =
        previousVisualLine?.reduce((length, part) => length + part.text.length, 0) ??
        0;
      const isShortStartingContinuation =
        allowShortStartingWrappedParagraph &&
        lines.length === 0 &&
        currentParagraph.length === 1;
      const isSyntheticTitleTransition =
        reconstructWrappedCoverLetterParagraph &&
        lines.length === 0 &&
        currentParagraph.length === 1 &&
        currentParagraph[0].map((part) => part.text).join("") === "Cover Letter";
      const paragraphBoundary =
        reconstructWrappedCoverLetterParagraph &&
        typeof currentY === "number" &&
        (Math.abs(placement.y - currentY) > 15 ||
          (currentParagraph.length > 0 &&
            previousVisualLineLength < 80 &&
            placement.text.length >= 80 &&
            !isShortStartingContinuation));
      if (paragraphBoundary) {
        flushParagraph();
      }
      if (
        (!reconstructWrappedCoverLetterParagraph && lines.length > 1) ||
        (reconstructWrappedCoverLetterParagraph && paragraphBoundary)
      ) {
        const syntheticTitleSpacingLines = isSyntheticTitleTransition ? 2 : 0;
        for (
          let blankLine = Math.max(
            0,
            skippedPdfLines(currentY, placement.y) -
              syntheticTitleSpacingLines,
          );
          blankLine > 0;
          blankLine -= 1
        ) {
          lines.push("<p></p>");
        }
      }
      currentLineEndsAtEol = false;
    }
    if (
      currentLine.length &&
      !currentLine[currentLine.length - 1].text.endsWith(" ") &&
      !placement.continuation
    ) {
      currentLine.push({ text: " " });
    }
    currentLine.push({
      text: placement.text,
      href: placement.href,
    });
    currentLineEndsAtEol = placement.hasEOL;
    currentY = placement.y;
  }
  flushLine();
  const finalParagraphCharacterCount = currentParagraph.reduce(
    (total, line) =>
      total +
      line.reduce(
        (lineLength, part) => lineLength + part.text.length,
        0,
      ),
    0,
  );
  const endsWithWrappedParagraph =
    reconstructWrappedCoverLetterParagraph &&
    finalParagraphCharacterCount >= 90;
  flushParagraph();
  return {
    richText: serializeRichDocument(lines.join(""), { provenance: "imported" }),
    startsWithWrappedParagraph:
      reconstructWrappedCoverLetterParagraph &&
      (firstPdfVisualLineLength(linkedPlacements) >= 90 ||
        (allowShortStartingWrappedParagraph &&
          (firstParagraphCharacterCount ?? 0) >= 90)),
    endsWithWrappedParagraph,
  };
}

async function readPdfFile(file: ResumeImportFile): Promise<PdfPageImport> {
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

      const pageInputs: Array<{
        text: string;
        items: unknown[];
        annotations: unknown[];
      }> = [];
      const pages: string[] = [];
      const richPages: PdfRichPageImport[] = [];
      let hasRichPages = false;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const annotations = await page.getAnnotations({ intent: "display" });
        const text = pageText(content.items);
        pageInputs.push({
          text,
          items: content.items,
          annotations,
        });
        if (text) pages.push(text);
      }

      const isCoverLetterPdf =
        pdfTextPlacements(pageInputs[0]?.items ?? [])[0]?.text ===
        "Cover Letter";
      for (const [pageIndex, pageInput] of pageInputs.entries()) {
        const placements = pdfTextPlacements(pageInput.items);
        const previousPage = richPages[richPages.length - 1];
        const allowShortStartingWrappedParagraph =
          isCoverLetterPdf &&
          pageIndex > 0 &&
          previousPage?.endsWithWrappedParagraph === true;
        const shouldReconstructWrappedParagraph =
          isCoverLetterPdf &&
          pageIndex > 0 &&
          (firstPdfVisualLineLength(placements) >= 90 ||
            allowShortStartingWrappedParagraph);
        const richPage = pageRichText(
          pageInput.items,
          pageInput.annotations,
          shouldReconstructWrappedParagraph
            ? {
                reconstructWrappedCoverLetterParagraph: true,
                allowShortStartingWrappedParagraph,
              }
            : undefined,
        );
        if (richPage) {
          hasRichPages = true;
          richPages.push(richPage);
        } else if (pageInput.text) {
          richPages.push({
            richText: serializeRichDocument(
              `<p>${escapePdfHtml(pageInput.text)}</p>`,
              {
                provenance: "imported",
              },
            ),
            startsWithWrappedParagraph: false,
            endsWithWrappedParagraph: false,
          });
        }
      }
      return {
        text: pages.join("\n\n"),
        richText: hasRichPages
          ? serializeRichDocument(
              richPages.reduce((joined, page, index) => {
                const pageText = page.richText
                  .replace(/^<!-- draftline-rich-document:v1 -->\s*/, "")
                  .replace(
                    /^<!-- draftline-rich-document:provenance=imported -->\s*/,
                    "",
                  )
                  .trim();
                if (index === 0) return pageText;
                const previousPage = richPages[index - 1];
                if (
                  previousPage.endsWithWrappedParagraph &&
                  page.startsWithWrappedParagraph
                ) {
                  const firstParagraphEnd = pageText.indexOf("</p>");
                  if (firstParagraphEnd > 0) {
                    return `${joined.replace(
                      /<\/p>\s*$/,
                      "",
                    )} ${pageText.slice(0, firstParagraphEnd).replace(
                      /^<p>/,
                      "",
                    )}${pageText.slice(firstParagraphEnd)}`;
                  }
                }
                return `${joined}<p></p>${pageText}`;
              }, ""),
              { provenance: "imported" },
            )
          : undefined,
      };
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
      "No file was selected. Choose a .txt, editable .docx, or text-based .pdf file to import.",
    );
  }

  const format = validateFile(file);
  if (format === "html") {
    const richText = await readHtmlFile(file);
    return {
      rawText: validateResumeText(richDocumentToPlainText(richText), format),
      richText,
      source: "upload",
      format,
    };
  }
  if (format === "docx") {
    const richText = await readDocxFile(file);
    return {
      rawText: validateResumeText(richDocumentToPlainText(richText), format),
      richText,
      source: "upload",
      format,
    };
  }
  const imported =
    format === "text" ? await readTextFile(file) : await readPdfFile(file);
  if (format === "pdf") {
    const pdf = imported as PdfPageImport;
    const richText = pdf.richText;
    return {
      rawText: validateResumeText(
        richText ? richDocumentToPlainText(richText) : pdf.text,
        format,
      ),
      ...(richText ? { richText } : {}),
      source: "upload",
      format,
    };
  }
  return {
    rawText: validateResumeText(imported as string, format),
    source: "upload",
    format,
  };
}