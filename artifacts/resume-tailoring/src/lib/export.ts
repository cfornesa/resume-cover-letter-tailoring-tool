import type { GenerationType } from '@workspace/api-zod';
import {
  isImportedRichDocument,
  richDocumentToBlocks,
  richDocumentToEditorHtml,
  richDocumentToMarkdown,
  richDocumentToPlainText,
  serializeRichDocument,
  type RichDocumentBlock,
  type RichTextRun,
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
  const markdown = richDocumentToMarkdown(content);
  const normalized = richDocumentToBlocks(content)
    ? preserveRichMarkdownBreaks(markdown.replace(/\r\n?/g, '\n')).trim()
    : normalizeDocumentText(markdown);
  return `# ${exportLabel(type)}\n\n${normalized}\n`;
}

function preserveRichMarkdownBreaks(markdown: string): string {
  return markdown.replace(
    /([^\n])\n(?!(?:[ \t]*(?:[-+*]|\d+\.)\s))(?=[^\n])/g,
    '$1  \n',
  );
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
        blob: createPdfBlob(title, prepareRichExportContent(content)),
        filename: `${sanitizeFilename(title)}.pdf`,
        mimeType,
      };
    }
    case 'docx': {
      const mimeType =
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      return {
        blob: createDocxBlob(title, prepareRichExportContent(content)),
        filename: `${sanitizeFilename(title)}.docx`,
        mimeType,
      };
    }
  }
}

function prepareRichExportContent(content: string): string {
  return isImportedRichDocument(content)
    ? serializeRichDocument(
        richDocumentToEditorHtml(content, { splitParagraphBreaks: true }),
        { provenance: 'imported' },
      )
    : content;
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

type PdfLine = {
  runs: RichTextRun[];
  size: number;
  indent: number;
  height: number;
};

function appendPdfRun(
  runs: RichTextRun[],
  run: RichTextRun,
  sameSourceRun = false,
): void {
  if (!run.text) return;
  const previous = runs[runs.length - 1];
  if (
    previous &&
    previous.bold === run.bold &&
    previous.italic === run.italic &&
    previous.strike === run.strike &&
    previous.href === run.href &&
    (sameSourceRun || !(previous.href && run.href))
  ) {
    previous.text += run.text;
  } else {
    runs.push({ ...run });
  }
}

function wrapRichRuns(runs: RichTextRun[], maxCharacters: number): RichTextRun[][] {
  const lines: RichTextRun[][] = [[]];
  let length = 0;
  const newLine = (preserveEmpty = false) => {
    if (preserveEmpty || lines[lines.length - 1].length) {
      lines.push([]);
      length = 0;
    }
  };

  for (const run of runs) {
    let hasRenderedSourceText = false;
    const segments = run.text.split('\n');
    for (const [segmentIndex, segment] of segments.entries()) {
      if (segment) {
        for (const token of segment.match(/\s+|\S+/g) ?? []) {
          if (/^\s+$/.test(token) && length === 0) continue;
          if (length && length + token.length > maxCharacters) {
            newLine();
            if (/^\s+$/.test(token)) continue;
          }
          let remaining = token;
          while (remaining.length > maxCharacters) {
            appendPdfRun(lines[lines.length - 1], {
              ...run,
              text: remaining.slice(0, maxCharacters),
            }, hasRenderedSourceText);
            hasRenderedSourceText = true;
            remaining = remaining.slice(maxCharacters);
            length = maxCharacters;
            newLine();
          }
          if (remaining) {
            appendPdfRun(lines[lines.length - 1], {
              ...run,
              text: remaining,
            }, hasRenderedSourceText);
            hasRenderedSourceText = true;
            length += remaining.length;
          }
        }
      }
      if (segmentIndex < segments.length - 1) newLine(true);
    }
  }
  return lines.length ? lines : [[]];
}

function richBlockToPdfLines(
  block: RichDocumentBlock,
  listIndexes: Map<string, number>,
): PdfLine[] {
  const runs = block.text.map((run) => ({ ...run }));
  const level = block.level ?? 0;
  let size = 10;
  let indent = 0;
  if (block.kind === 'heading') {
    size = Math.max(11, 18 - ((block.level ?? 1) - 1) * 2);
    for (const run of runs) run.bold = true;
  } else if (block.kind === 'blockquote') {
    indent = 14;
    for (const run of runs) run.italic = true;
    runs.unshift({ text: '│ ' });
  } else if (block.kind === 'list-item') {
    indent = 16 + level * 14;
    const key = richListKey(block);
    const itemNumber =
      (listIndexes.get(key) ?? block.listStart ?? 1) +
      (listIndexes.has(key) ? 1 : 0);
    listIndexes.set(key, itemNumber);
    runs.unshift({
      text: block.ordered ? `${itemNumber}. ` : '• ',
      bold: true,
    });
  }

  return wrapRichRuns(runs, Math.max(30, 94 - Math.ceil(indent / 5))).map(
    (line) => ({
      runs: line,
      size,
      indent,
      height: size > 12 ? 20 : 14,
    }),
  );
}

function richDocumentToPdfLines(
  title: string,
  blocks: RichDocumentBlock[],
): PdfLine[] {
  const lines: PdfLine[] = [
    { runs: [{ text: title, bold: true }], size: 16, indent: 0, height: 22 },
    { runs: [], size: 10, indent: 0, height: 14 },
  ];
  const listIndexes = new Map<string, number>();
  for (const block of blocks) {
    lines.push(...richBlockToPdfLines(block, listIndexes));
  }
  return lines;
}

function pdfFont(run: RichTextRun): string {
  if (run.bold && run.italic) return 'F4';
  if (run.bold) return 'F2';
  if (run.italic) return 'F3';
  return 'F1';
}

function pdfRunWidth(run: RichTextRun, size: number): number {
  return Array.from(run.text).length * size * 0.5;
}

function createRichPdfBlob(title: string, blocks: RichDocumentBlock[]): Blob {
  const lines = richDocumentToPdfLines(title, blocks);
  const pages: PdfLine[][] = [];
  let page: PdfLine[] = [];
  let pageHeight = 0;
  for (const line of lines) {
    if (page.length && pageHeight + line.height > 700) {
      pages.push(page);
      page = [];
      pageHeight = 0;
    }
    page.push(line);
    pageHeight += line.height;
  }
  if (page.length) pages.push(page);

  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages
      .map((_, index) => `${7 + index * 2} 0 R`)
      .join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique /Encoding /WinAnsiEncoding >>',
  ];
  const pageAnnotations: Array<Array<{ x: number; y: number; width: number; size: number; href: string }>> = [];
  const streams: string[] = [];

  for (const pageLines of pages) {
    let y = 756;
    const annotations: Array<{
      x: number;
      y: number;
      width: number;
      size: number;
      href: string;
    }> = [];
    const stream = ['BT'];
    for (const line of pageLines) {
      let x = 54 + line.indent;
      for (const run of line.runs) {
        const visibleText = pdfSafeText(run.text);
        if (!visibleText) continue;
        stream.push(
          `${pdfFont(run)} ${line.size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${visibleText}) Tj`,
        );
        const width = pdfRunWidth(run, line.size);
        if (run.href) {
          annotations.push({
            x,
            y: y - 3,
            width,
            size: line.size,
            href: run.href,
          });
        }
        x += width;
      }
      y -= line.height;
    }
    stream.push('ET');
    streams.push(stream.join('\n'));
    pageAnnotations.push(annotations);
  }

  const annotationStart = 7 + pages.length * 2;
  for (const [pageIndex, annotations] of pageAnnotations.entries()) {
    const annotationRefs = annotations.map(
      (_, index) => `${annotationStart + pageAnnotations
        .slice(0, pageIndex)
        .reduce((sum, pageItems) => sum + pageItems.length, 0) + index} 0 R`,
    );
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${
        8 + pageIndex * 2
      } 0 R${annotationRefs.length ? ` /Annots [${annotationRefs.join(' ')}]` : ''} >>`,
      `<< /Length ${new TextEncoder().encode(streams[pageIndex]).length} >>\nstream\n${streams[pageIndex]}\nendstream`,
    );
  }
  for (const annotations of pageAnnotations) {
    for (const annotation of annotations) {
      objects.push(
        `<< /Type /Annot /Subtype /Link /Rect [${annotation.x.toFixed(1)} ${annotation.y.toFixed(1)} ${(annotation.x + annotation.width).toFixed(1)} ${(annotation.y + annotation.size + 2).toFixed(1)}] /Border [0 0 1] /A << /S /URI /URI (${pdfSafeText(annotation.href)}) >> >>`,
      );
    }
  }
  return serializePdfObjects(objects);
}

function createPdfBlob(title: string, content: string): Blob {
  const richBlocks = richDocumentToBlocks(content);
  if (richBlocks) return createRichPdfBlob(title, richBlocks);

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

  return serializePdfObjects(objects);
}

function serializePdfObjects(objects: string[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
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

function wordRunProperties(run: RichTextRun): string {
  const properties = [
    run.bold ? '<w:b/>' : '',
    run.italic ? '<w:i/>' : '',
    run.strike ? '<w:strike/>' : '',
    run.href ? '<w:color w:val="0563C1"/><w:u w:val="single"/>' : '',
  ].join('');
  return properties ? `<w:rPr>${properties}</w:rPr>` : '';
}

function wordRun(run: RichTextRun): string {
  const text = run.text
    .split('\n')
    .map((part, index) => {
      const preserve = /^\s|\s$/.test(part);
      return `${index ? '<w:br/>' : ''}${part ? `<w:t${preserve ? ' xml:space="preserve"' : ''}>${xmlEscape(part)}</w:t>` : ''}`;
    })
    .join('');
  return `<w:r>${wordRunProperties(run)}${text || '<w:t></w:t>'}</w:r>`;
}

function wordRichRun(run: RichTextRun, links: Map<string, string>): string {
  const rendered = wordRun(run);
  if (!run.href) return rendered;
  if (!links.has(run.href)) links.set(run.href, `rId${links.size + 2}`);
  return `<w:hyperlink r:id="${links.get(run.href)}">${rendered}</w:hyperlink>`;
}

function richListKey(block: RichDocumentBlock): string {
  return block.listId === undefined
    ? `fallback:${block.ordered ? 'ordered' : 'bullet'}:${block.level ?? 0}`
    : `list:${block.listId}`;
}

function wordRichParagraph(
  block: RichDocumentBlock,
  links: Map<string, string>,
  numberingIds: Map<string, number>,
): string {
  const properties: string[] = [];
  if (block.kind === 'heading') {
    properties.push(`<w:pStyle w:val="Heading${block.level ?? 1}"/>`);
  }
  if (block.kind === 'list-item') {
    properties.push(
      `<w:numPr><w:ilvl w:val="${block.level ?? 0}"/><w:numId w:val="${numberingIds.get(richListKey(block))}"/></w:numPr>`,
    );
  }
  if (block.kind === 'blockquote') {
    properties.push(
      '<w:ind w:left="720"/><w:pBdr><w:left w:val="single" w:sz="8" w:space="8" w:color="B7C9D6"/></w:pBdr>',
    );
  }
  const paragraphProperties = properties.length
    ? `<w:pPr>${properties.join('')}</w:pPr>`
    : '';
  const runs = block.text.map((run) => wordRichRun(run, links)).join('');
  return `<w:p>${paragraphProperties}${runs || '<w:r><w:t></w:t></w:r>'}</w:p>`;
}

function wordNumberingLevels(ordered: boolean): string {
  return Array.from({ length: 9 }, (_, level) => {
    const left = (level + 1) * 720;
    const marker = ordered ? `%${level + 1}.` : '•';
    const format = ordered ? 'decimal' : 'bullet';
    return `<w:lvl w:ilvl="${level}"><w:numFmt w:val="${format}"/><w:lvlText w:val="${marker}"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`;
  }).join('');
}

type WordNumbering = {
  ids: Map<string, number>;
  definitions: Array<{
    numId: number;
    ordered: boolean;
    level: number;
    start?: number;
  }>;
};

function createNumbering(blocks: RichDocumentBlock[]): WordNumbering {
  const ids = new Map<string, number>();
  const definitions: Array<{
    numId: number;
    ordered: boolean;
    level: number;
    start?: number;
  }> = [];
  let nextNumId = 3;
  let bulletBaseAssigned = false;
  let orderedBaseAssigned = false;

  for (const block of blocks) {
    if (block.kind !== 'list-item') continue;
    const key = richListKey(block);
    if (ids.has(key)) continue;

    let numId: number;
    if (block.ordered && !orderedBaseAssigned) {
      numId = 2;
      orderedBaseAssigned = true;
    } else if (!block.ordered && !bulletBaseAssigned) {
      numId = 1;
      bulletBaseAssigned = true;
    } else {
      numId = nextNumId++;
    }
    ids.set(key, numId);
    definitions.push({
      numId,
      ordered: Boolean(block.ordered),
      level: block.level ?? 0,
      start: block.listStart,
    });
  }

  return { ids, definitions };
}

function createDocxBlob(title: string, content: string): Blob {
  const parsedRichBlocks = richDocumentToBlocks(content);
  const richBlocks =
    parsedRichBlocks?.[0]?.kind === 'paragraph' &&
    parsedRichBlocks[0].text.length === 1 &&
    parsedRichBlocks[0].text[0].text === title &&
    !parsedRichBlocks[0].text[0].bold &&
    !parsedRichBlocks[0].text[0].italic &&
    !parsedRichBlocks[0].text[0].strike &&
    !parsedRichBlocks[0].text[0].href
      ? parsedRichBlocks.slice(1)
      : parsedRichBlocks;
  const links = new Map<string, string>();
  const numbering = richBlocks ? createNumbering(richBlocks) : undefined;
  const paragraphs = richBlocks
    ? richBlocks
        .map((block) => wordRichParagraph(block, links, numbering!.ids))
        .join('')
    : normalizeDocumentText(richDocumentToPlainText(content))
        .split('\n')
        .map((line) => wordParagraph(line))
        .join('');
  const documentNamespace =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
    (richBlocks
      ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
      : '');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${documentNamespace}><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>${xmlEscape(title)}</w:t></w:r></w:p>${paragraphs}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  const relationships = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...(richBlocks
      ? [
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>',
        ]
      : []),
    ...Array.from(
      links,
      ([href, id]) =>
        `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(href)}" TargetMode="External"/>`,
    ),
    '</Relationships>',
  ].join('');
  const files: ZipFile[] = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${richBlocks ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : ''}</Types>`,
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
      data: richBlocks
        ? relationships
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    },
    {
      name: 'word/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`,
    },
    ...(richBlocks
      ? [
          {
            name: 'word/numbering.xml',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0">${wordNumberingLevels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1">${wordNumberingLevels(true)}</w:abstractNum>${numbering!.definitions.map(({ numId, ordered, level, start }) => `<w:num w:numId="${numId}"><w:abstractNumId w:val="${ordered ? 1 : 0}"/>${ordered && start !== undefined ? `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride>` : ''}</w:num>`).join('')}</w:numbering>`,
          },
        ]
      : []),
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