import type { GenerationType } from '@workspace/api-zod';
import {
  richDocumentToMarkdown,
  richDocumentToPlainText,
} from '@/lib/rich-document';

export type ExportFormat = 'markdown' | 'pdf' | 'docx';

export interface ExportFile {
  blob: Blob;
  filename: string;
  mimeType: string;
}

export class ExportCancelledError extends Error {
  constructor() {
    super('The export was canceled.');
    this.name = 'ExportCancelledError';
  }
}

export function isExportCancelled(error: unknown): boolean {
  return (
    error instanceof ExportCancelledError ||
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error as { name?: unknown }).name === 'AbortError')
  );
}

/**
 * Keep download names predictable and portable across operating systems. The
 * result intentionally contains no date or random identifier so a re-export
 * replaces the same file instead of creating a new name every time.
 */
export function sanitizeFilename(value: string, fallback = 'document'): string {
  const ascii = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '');
  const safe = ascii
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 80)
    .replace(/-+$/g, '');
  return safe || fallback;
}

export function exportLabel(type: GenerationType): string {
  return type === 'resume' ? 'Tailored Resume' : 'Cover Letter';
}

export function markdownFilename(type: GenerationType): string {
  return `${sanitizeFilename(exportLabel(type))}.md`;
}

export function serializeMarkdown(
  type: GenerationType,
  content: string,
): string {
  const normalized = normalizeDocumentText(richDocumentToMarkdown(content));
  return `# ${exportLabel(type)}\n\n${normalized}\n`;
}

export function createExportFile(
  type: GenerationType,
  format: ExportFormat,
  content: string,
): ExportFile {
  const title = exportLabel(type);
  switch (format) {
    case 'markdown': {
      const mimeType = 'text/markdown;charset=utf-8';
      return {
        blob: new Blob([serializeMarkdown(type, content)], { type: mimeType }),
        filename: markdownFilename(type),
        mimeType,
      };
    }
    case 'pdf': {
      const mimeType = 'application/pdf';
      return {
        blob: createPdfBlob(title, content),
        filename: `${sanitizeFilename(title)}.pdf`,
        mimeType,
      };
    }
    case 'docx': {
      const mimeType =
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      return {
        blob: createDocxBlob(title, content),
        filename: `${sanitizeFilename(title)}.docx`,
        mimeType,
      };
    }
  }
}

export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  if (typeof window === 'undefined') {
    throw new Error('Downloads are only available in a browser.');
  }

  const browserWindow = window as Window & {
    showSaveFilePicker?: (options: {
      suggestedName: string;
      types?: Array<{
        description: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<{
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };

  if (browserWindow.showSaveFilePicker) {
    try {
      const handle = await browserWindow.showSaveFilePicker({
        suggestedName: filename,
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (error) {
      if (isExportCancelled(error)) {
        throw new ExportCancelledError();
      }
      throw error;
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function normalizeDocumentText(content: string): string {
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function wrapText(line: string, maxCharacters: number): string[] {
  if (!line) return [''];
  const words = line.trim().split(/\s+/);
  const wrapped: string[] = [];
  let current = '';
  for (const originalWord of words) {
    let word = originalWord;
    if (word.length > maxCharacters) {
      if (current) {
        wrapped.push(current);
        current = '';
      }
      while (word.length > maxCharacters) {
        wrapped.push(word.slice(0, maxCharacters));
        word = word.slice(maxCharacters);
      }
      if (!word) continue;
    }
    if (!current) {
      current = word;
    } else if (current.length + word.length + 1 <= maxCharacters) {
      current += ` ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }
  if (current) wrapped.push(current);
  return wrapped;
}

const PDF_WIN_ANSI_SPECIAL_CHARACTERS: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  'ƒ': 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  'ˆ': 0x88,
  '‰': 0x89,
  'Š': 0x8a,
  '‹': 0x8b,
  'Œ': 0x8c,
  'Ž': 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
  'š': 0x9a,
  '›': 0x9b,
  'œ': 0x9c,
  'ž': 0x9e,
  'Ÿ': 0x9f,
};

/**
 * Encode text for a standard PDF Type1 font. Helvetica has the WinAnsi glyph
 * set, so Latin-1 characters can be retained without shipping a font file.
 * Non-ASCII bytes are written as PDF octal escapes because the surrounding
 * PDF objects are assembled as UTF-8 strings.
 */
function pdfSafeText(value: string): string {
  return Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    const byte =
      codePoint >= 0xa0 && codePoint <= 0xff
        ? codePoint
        : PDF_WIN_ANSI_SPECIAL_CHARACTERS[character];

    if (byte === undefined) {
      return codePoint >= 0x20 && codePoint <= 0x7e
        ? character
            .replace(/\\/g, '\\\\')
            .replace(/\(/g, '\\(')
            .replace(/\)/g, '\\)')
        : '?';
    }
    return `\\${byte.toString(8).padStart(3, '0')}`;
  }).join('');
}

function createPdfBlob(title: string, content: string): Blob {
  const sourceLines = [
    title,
    '',
    ...normalizeDocumentText(richDocumentToPlainText(content))
      .split('\n')
      .flatMap((line) => wrapText(line, 94)),
  ];
  const linesPerPage = 50;
  const pages: string[][] = [];
  for (let index = 0; index < sourceLines.length; index += linesPerPage) {
    pages.push(sourceLines.slice(index, index + linesPerPage));
  }
  if (pages.length === 0) pages.push(['']);

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages
      .map((_, index) => `${4 + index * 2} 0 R`)
      .join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];

  for (const page of pages) {
    const stream = [
      'BT',
      '/F1 10 Tf',
      '54 756 Td',
      ...page.map(
        (line, index) =>
          `${index === 0 ? '' : '0 -14 Td ' }(${pdfSafeText(line)}) Tj`,
      ),
      'ET',
    ].join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${
        5 + pages.indexOf(page) * 2
      } 0 R >>`,
      `<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`,
    );
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [
    encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'),
  ];
  const offsets: number[] = [0];
  let offset = chunks[0].length;
  objects.forEach((object, index) => {
    offsets[index + 1] = offset;
    const bytes = encoder.encode(`${index + 1} 0 obj\n${object}\nendobj\n`);
    chunks.push(bytes);
    offset += bytes.length;
  });
  const xrefOffset = offset;
  const xref = [
    `xref\n0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets
      .slice(1)
      .map((item) => `${item.toString().padStart(10, '0')} 00000 n `),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    `startxref\n${xrefOffset}`,
    '%%EOF',
  ].join('\n');
  chunks.push(encoder.encode(`${xref}\n`));
  return new Blob(chunks.map(toArrayBuffer), { type: 'application/pdf' });
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wordParagraph(value: string): string {
  if (!value) return '<w:p/>';
  const preserve = /^\s|\s$/.test(value);
  return `<w:p><w:r><w:t${preserve ? ' xml:space="preserve"' : ''}>${xmlEscape(
    value,
  )}</w:t></w:r></w:p>`;
}

function createDocxBlob(title: string, content: string): Blob {
  const paragraphs = normalizeDocumentText(richDocumentToPlainText(content))
    .split('\n')
    .map((line) => wordParagraph(line))
    .join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>${xmlEscape(title)}</w:t></w:r></w:p>${paragraphs}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  const files: ZipFile[] = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    {
      name: 'word/document.xml',
      data: documentXml,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
    },
    {
      name: 'word/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`,
    },
  ];
  return new Blob([toArrayBuffer(createZip(files))], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

interface ZipFile {
  name: string;
  data: string;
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

function writeUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

function writeUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function createZip(files: ZipFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.data);
    const checksum = crc32(data);
    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    writeUint32(localView, 0, 0x04034b50);
    writeUint16(localView, 4, 20);
    writeUint16(localView, 6, 0x800);
    writeUint16(localView, 8, 0);
    writeUint16(localView, 10, 0);
    writeUint16(localView, 12, 0);
    writeUint32(localView, 14, checksum);
    writeUint32(localView, 18, data.length);
    writeUint32(localView, 22, data.length);
    writeUint16(localView, 26, name.length);
    localParts.push(localHeader, name, data);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    writeUint32(centralView, 0, 0x02014b50);
    writeUint16(centralView, 4, 20);
    writeUint16(centralView, 6, 20);
    writeUint16(centralView, 8, 0x800);
    writeUint16(centralView, 10, 0);
    writeUint16(centralView, 12, 0);
    writeUint16(centralView, 14, 0);
    writeUint32(centralView, 16, checksum);
    writeUint32(centralView, 20, data.length);
    writeUint32(centralView, 24, data.length);
    writeUint16(centralView, 28, name.length);
    writeUint16(centralView, 30, 0);
    writeUint16(centralView, 32, 0);
    writeUint16(centralView, 34, 0);
    writeUint16(centralView, 36, 0);
    writeUint32(centralView, 38, 0);
    writeUint32(centralView, 42, localOffset);
    centralParts.push(centralHeader, name);
    localOffset += localHeader.length + name.length + data.length;
  }

  const localLength = localParts.reduce((sum, part) => sum + part.length, 0);
  const centralLength = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  writeUint32(endView, 0, 0x06054b50);
  writeUint16(endView, 8, files.length);
  writeUint16(endView, 10, files.length);
  writeUint32(endView, 12, centralLength);
  writeUint32(endView, 16, localLength);

  const result = new Uint8Array(localLength + centralLength + end.length);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    result.set(part, cursor);
    cursor += part.length;
  }
  return result;
}