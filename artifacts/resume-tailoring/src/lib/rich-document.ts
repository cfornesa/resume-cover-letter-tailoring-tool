import MarkdownIt from 'markdown-it';

export const RICH_DOCUMENT_PREFIX = '<!-- draftline-rich-document:v1 -->';
export const AUTHORED_RICH_DOCUMENT_MARKER =
  '<!-- draftline-rich-document:provenance=authored -->';
export const IMPORTED_RICH_DOCUMENT_MARKER =
  '<!-- draftline-rich-document:provenance=imported -->';

export type RichDocumentProvenance = 'authored' | 'imported';

export type RichTextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  href?: string;
};

export type RichDocumentBlock =
  | {
      kind: 'paragraph' | 'heading' | 'blockquote' | 'list-item';
      level?: number;
      ordered?: boolean;
      listId?: number;
      listStart?: number;
      text: RichTextRun[];
    };

const markdownRenderer = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'");
}

export function isRichDocument(value: string): boolean {
  return value.trimStart().startsWith(RICH_DOCUMENT_PREFIX);
}

export function richDocumentProvenance(
  value: string,
): RichDocumentProvenance | undefined {
  if (!isRichDocument(value)) return undefined;
  const body = value
    .trimStart()
    .slice(RICH_DOCUMENT_PREFIX.length)
    .trimStart();
  if (body.startsWith(IMPORTED_RICH_DOCUMENT_MARKER)) return 'imported';
  if (body.startsWith(AUTHORED_RICH_DOCUMENT_MARKER)) return 'authored';
  // Older marked documents did not record provenance. Callers that know the
  // record came from an upload can migrate those documents during hydration.
  return undefined;
}

export function isImportedRichDocument(value: string): boolean {
  return richDocumentProvenance(value) === 'imported';
}

export function serializeRichDocument(
  html: string,
  options: { provenance?: RichDocumentProvenance } = {},
): string {
  const marker =
    options.provenance === 'imported'
      ? IMPORTED_RICH_DOCUMENT_MARKER
      : AUTHORED_RICH_DOCUMENT_MARKER;
  return `${RICH_DOCUMENT_PREFIX}\n${marker}\n${sanitizeRichHtml(html)}`;
}

function storedHtml(value: string): string | undefined {
  if (!isRichDocument(value)) return undefined;
  const body = value.trimStart().slice(RICH_DOCUMENT_PREFIX.length).trimStart();
  for (const marker of [
    AUTHORED_RICH_DOCUMENT_MARKER,
    IMPORTED_RICH_DOCUMENT_MARKER,
  ]) {
    if (body.startsWith(marker)) return body.slice(marker.length).trim();
  }
  return body;
}

type HtmlNode = {
  tag: string;
  attributes: Record<string, string>;
  children: Array<HtmlNode | string>;
};

function parseHtml(value: string): HtmlNode {
  const root: HtmlNode = { tag: 'root', attributes: {}, children: [] };
  const stack = [root];
  const tokenPattern = /<!--[\s\S]*?-->|<[^>]*>|[^<]+/g;

  for (const token of value.match(tokenPattern) ?? []) {
    if (token.startsWith('<!--')) continue;
    if (!token.startsWith('<')) {
      stack[stack.length - 1].children.push(decodeHtml(token));
      continue;
    }
    if (/^<\//.test(token)) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const match = token.match(/^<\s*([a-z0-9]+)([^>]*)>/i);
    if (!match) continue;
    const tag = match[1].toLowerCase();
    const attributes: Record<string, string> = {};
    for (const attribute of match[2].matchAll(
      /([a-z0-9:-]+)\s*=\s*(['"])(.*?)\2/gi,
    )) {
      attributes[attribute[1].toLowerCase()] = decodeHtml(attribute[3]);
    }
    const node: HtmlNode = { tag, attributes, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!/^(?:br|hr|img|input|meta|link)$/i.test(tag) && !/\/\s*>$/.test(token)) {
      stack.push(node);
    }
  }
  return root;
}

function safeHref(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || /[\u0000-\u001f\u007f]/.test(normalized)) return undefined;
  if (!/^(?:https?:\/\/|mailto:)/i.test(normalized)) return undefined;
  try {
    const url = new URL(normalized);
    if (url.protocol === 'mailto:') return normalized;
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? normalized
      : undefined;
  } catch {
    return undefined;
  }
}

const allowedBlockTags = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'ul',
  'ol',
  'li',
  'div',
  'section',
  'article',
]);
const allowedInlineTags = new Set([
  'strong',
  'b',
  'em',
  'i',
  's',
  'strike',
  'del',
  'a',
  'br',
]);
const droppedContentTags = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'template',
  'svg',
  'math',
]);

type RichHtmlOptions = {
  splitParagraphBreaks?: boolean;
};

function renderSafeHtmlNode(
  node: HtmlNode,
  options: RichHtmlOptions = {},
): string {
  if (droppedContentTags.has(node.tag)) return '';
  if (node.tag === 'root') {
    return node.children
      .map((child) =>
        typeof child === 'string'
          ? escapeHtml(child)
          : renderSafeHtmlNode(child, options),
      )
      .join('');
  }
  if (node.tag === 'br') return '<br>';

  if (node.tag === 'p' && options.splitParagraphBreaks) {
    const placeholderBreaks = node.children.filter(
      (child) => typeof child !== 'string' && child.tag === 'br',
    ).length;
    const hasOnlyPlaceholderContent =
      placeholderBreaks === 1 &&
      node.children.every(
        (child) =>
          (typeof child === 'string' && !child.trim()) ||
          (typeof child !== 'string' && child.tag === 'br'),
      );
    if (hasOnlyPlaceholderContent) return '<p></p>';
    const hasOnlyWhitespaceContent =
      placeholderBreaks === 0 &&
      node.children.every(
        (child) => typeof child === 'string' && !child.trim(),
      );
    if (hasOnlyWhitespaceContent) return '<p></p>';

    const paragraphs: Array<Array<HtmlNode | string>> = [[]];
    for (const child of node.children) {
      if (typeof child !== 'string' && child.tag === 'br') {
        paragraphs.push([]);
      } else {
        paragraphs[paragraphs.length - 1].push(child);
      }
    }
    if (paragraphs.length > 1) {
      return paragraphs
        .map(
          (paragraph) =>
            `<p>${paragraph
              .map((child) =>
                typeof child === 'string'
                  ? escapeHtml(child)
                  : renderSafeHtmlNode(child, options),
              )
              .join('')}</p>`,
        )
        .join('');
    }
  }

  const children = node.children
    .map((child) =>
      typeof child === 'string'
        ? escapeHtml(child)
        : renderSafeHtmlNode(child, options),
    )
    .join('');
  if (!allowedBlockTags.has(node.tag) && !allowedInlineTags.has(node.tag)) {
    return children;
  }
  if (node.tag === 'a') {
    const href = safeHref(node.attributes.href);
    return href
      ? `<a href="${escapeHtml(href)}">${children}</a>`
      : children;
  }
  if (node.tag === 'ol') {
    const start = parseOrderedListStart(node);
    return `<ol${start === undefined ? '' : ` start="${start}"`}>${children}</ol>`;
  }
  return `<${node.tag}>${children}</${node.tag}>`;
}

/**
 * Keep source HTML limited to the tags and link schemes supported by the
 * editor. Unsupported markup loses formatting but retains readable text.
 */
export function sanitizeRichHtml(
  value: string,
  options: RichHtmlOptions = {},
): string {
  if (!value.trim()) return '<p></p>';
  return renderSafeHtmlNode(parseHtml(value), options).trim() || '<p></p>';
}

export function sanitizeRichDocument(value: string): string | undefined {
  if (!isRichDocument(value)) return undefined;
  const provenance = richDocumentProvenance(value);
  if (provenance) return serializeRichDocument(value, { provenance });
  // Preserve legacy unknown provenance until a record-level source can safely
  // identify it as an imported line-oriented document.
  return `${RICH_DOCUMENT_PREFIX}\n${sanitizeRichHtml(value)}`;
}

function parseOrderedListStart(node: HtmlNode): number | undefined {
  if (node.tag !== 'ol') return undefined;
  const value = node.attributes.start?.trim();
  if (!value || !/^-?\d+$/.test(value)) return undefined;
  const start = Number(value);
  return Number.isSafeInteger(start) ? start : undefined;
}

function inlineRuns(
  children: Array<HtmlNode | string>,
  marks: Omit<RichTextRun, 'text'> = {},
): RichTextRun[] {
  const runs: RichTextRun[] = [];
  const append = (run: RichTextRun) => {
    if (!run.text) return;
    const previous = runs[runs.length - 1];
    if (
      previous &&
      previous.bold === run.bold &&
      previous.italic === run.italic &&
      previous.strike === run.strike &&
      previous.href === run.href &&
      !(previous.href && run.href)
    ) {
      previous.text += run.text;
    } else {
      runs.push(run);
    }
  };

  for (const child of children) {
    if (typeof child === 'string') {
      append({ ...marks, text: child.replace(/\s+/g, ' ') });
      continue;
    }
    if (child.tag === 'br') {
      append({ ...marks, text: '\n' });
      continue;
    }
    const nextMarks = { ...marks };
    if (/^(?:strong|b)$/i.test(child.tag)) nextMarks.bold = true;
    if (/^(?:em|i)$/i.test(child.tag)) nextMarks.italic = true;
    if (/^(?:s|strike|del)$/i.test(child.tag)) nextMarks.strike = true;
    if (child.tag === 'a') nextMarks.href = safeHref(child.attributes.href);
    for (const run of inlineRuns(child.children, nextMarks)) append(run);
  }
  return runs;
}

function inlineChildren(node: HtmlNode): Array<HtmlNode | string> {
  return node.children.filter(
    (child) =>
      typeof child === 'string' ||
      !/^(?:ul|ol)$/i.test(child.tag),
  );
}

function listBlocks(
  node: HtmlNode,
  ordered: boolean,
  level: number,
  listIds: { next: number },
): RichDocumentBlock[] {
  const blocks: RichDocumentBlock[] = [];
  const listId = listIds.next++;
  const listStart = ordered ? parseOrderedListStart(node) : undefined;
  for (const child of node.children) {
    if (typeof child === 'string' || child.tag !== 'li') continue;
    const inline = inlineChildren(child);
    blocks.push({
      kind: 'list-item',
      ordered,
      level,
      listId,
      listStart,
      text: inlineRuns(inline),
    });
    for (const nested of child.children) {
      if (typeof nested !== 'string' && /^(?:ul|ol)$/i.test(nested.tag)) {
        blocks.push(
          ...listBlocks(nested, nested.tag === 'ol', level + 1, listIds),
        );
      }
    }
  }
  return blocks;
}

function blockNodes(
  nodes: Array<HtmlNode | string>,
  blocks: RichDocumentBlock[],
  listIds: { next: number },
): void {
  for (const node of nodes) {
    if (typeof node === 'string') {
      if (node.trim()) blocks.push({ kind: 'paragraph', text: inlineRuns([node]) });
      continue;
    }
    if (/^h[1-6]$/i.test(node.tag)) {
      blocks.push({
        kind: 'heading',
        level: Number(node.tag.slice(1)),
        text: inlineRuns(node.children),
      });
    } else if (/^p$/i.test(node.tag)) {
      blocks.push({ kind: 'paragraph', text: inlineRuns(node.children) });
    } else if (/^blockquote$/i.test(node.tag)) {
      const nested: RichDocumentBlock[] = [];
      blockNodes(node.children, nested, listIds);
      if (nested.length) {
        blocks.push(
          ...nested.map((block) => ({
            ...block,
            kind: 'blockquote' as const,
          })),
        );
      } else {
        blocks.push({ kind: 'blockquote', text: inlineRuns(node.children) });
      }
    } else if (/^(?:ul|ol)$/i.test(node.tag)) {
      blocks.push(...listBlocks(node, node.tag === 'ol', 0, listIds));
    } else if (/^(?:div|section|article)$/i.test(node.tag)) {
      blockNodes(node.children, blocks, listIds);
    } else if (node.tag !== 'br') {
      const text = inlineRuns(node.children);
      if (text.length) blocks.push({ kind: 'paragraph', text });
    }
  }
}

export function richDocumentToBlocks(
  value: string,
): RichDocumentBlock[] | undefined {
  const html = storedHtml(value);
  if (!html) return undefined;
  const blocks: RichDocumentBlock[] = [];
  blockNodes(parseHtml(html).children, blocks, { next: 0 });
  return blocks;
}

export function plainTextToEditorHtml(
  value: string,
  options: { splitParagraphBreaks?: boolean } = {},
): string {
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '<p></p>';
  return normalized
    .split(/\n{2,}/)
    .flatMap((paragraph) =>
      options.splitParagraphBreaks
        ? paragraph.split('\n').map((line) => `<p>${escapeHtml(line)}</p>`)
        : [
            `<p>${paragraph
              .split('\n')
              .map(escapeHtml)
              .join('<br>')}</p>`,
          ],
    )
    .join('');
}

const generatedResumeSectionPattern =
  /Professional Summary|Technical Skills|Professional Experience|Projects|Education|Certifications/g;
const generatedResumeSections = new Set([
  'Professional Summary',
  'Technical Skills',
  'Professional Experience',
  'Projects',
  'Education',
  'Certifications',
]);

function nonEmptyResumeLines(value: string): string[] {
  return value
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitFlattenedResumeLine(
  line: string,
  section: string,
): string[] {
  let value = line;
  if (section === 'Professional Experience') {
    value = value.replace(
      /(\))(?=[A-Z][A-Za-z][^|]*\|[^|]*$)/g,
      '$1\n',
    );
  }
  if (section === 'Education') {
    value = value.replace(
      /(?<=[A-Za-z])(?=(?:M\.S\.|M\.A\.|B\.S\.|B\.A\.|A\.A\.)\s)/g,
      '\n',
    );
  }
  return nonEmptyResumeLines(value);
}

function stripResumeBullet(line: string): string {
  return line.replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim();
}

function isResumeEntryHeading(line: string): boolean {
  return (
    /\|\s*(?:[A-Z][a-z]+(?:\s+\d{4})?|Present|Currently)/.test(line) ||
    /\s[–-]\s/.test(line)
  );
}

function formatGeneratedResumeSection(
  section: string,
  source: string,
): string {
  if (section === 'Education') {
    return nonEmptyResumeLines(source)
      .map((line) => {
        const parts = splitFlattenedResumeLine(line, section);
        if (parts.length > 1) {
          return `### ${parts[0]}\n${parts.slice(1).join(' ')}`;
        }
        const degreeIndex = line.search(
          /(?:M\.S\.|M\.A\.|B\.S\.|B\.A\.|A\.A\.)\s/,
        );
        if (degreeIndex <= 0) return `### ${stripResumeBullet(line)}`;
        return `### ${line.slice(0, degreeIndex).trim()}\n${line
          .slice(degreeIndex)
          .trim()}`;
      })
      .join('\n\n');
  }

  const lines = nonEmptyResumeLines(source).flatMap((line) =>
    splitFlattenedResumeLine(line, section),
  );
  if (!lines.length) return '';

  if (section === 'Professional Summary') {
    return lines.join('\n\n');
  }
  if (section === 'Technical Skills') {
    return lines
      .map((line) => {
        const match = line.match(/^([^:]{2,40}):\s*(.*)$/);
        if (!match) return `- ${stripResumeBullet(line)}`;
        return `- **${match[1].trim()}:** ${match[2].trim()}`;
      })
      .join('\n');
  }
  if (section === 'Certifications') {
    return lines.map((line) => `- ${stripResumeBullet(line)}`).join('\n');
  }
  const entries: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) entries.push(current.join('\n'));
    current = [];
  };
  for (const line of lines) {
    if (isResumeEntryHeading(line)) {
      flush();
      current.push(`### ${stripResumeBullet(line)}`);
    } else {
      current.push(`- ${stripResumeBullet(line)}`);
    }
  }
  flush();
  return entries.join('\n\n');
}

/**
 * Provider responses occasionally contain a plain-text resume with recognizable
 * section labels but no Markdown boundaries. Only normalize when at least two
 * known resume sections are present; arbitrary prose remains untouched.
 */
export function normalizeGeneratedResumeMarkdown(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized || /^\s*#{1,6}\s/m.test(normalized)) return normalized;

  const matches = [...normalized.matchAll(generatedResumeSectionPattern)];
  const distinctSections = new Set(matches.map((match) => match[0]));
  if (matches.length < 2 || distinctSections.size < 2) return normalized;
  const hasConcatenatedSection = matches.some((match) => {
    const next = normalized[(match.index ?? 0) + match[0].length];
    return Boolean(next && /[A-Z0-9]/.test(next));
  });
  const hasExistingMarkdownMarkers =
    /^\s*(?:[-*+]\s|\d+[.)]\s|\*\*[^*\n]+\*\*)/m.test(normalized);
  if (!hasConcatenatedSection && hasExistingMarkdownMarkers) return normalized;

  const blocks: string[] = [];
  const firstMatch = matches[0];
  const preamble = normalized.slice(0, firstMatch.index ?? 0).trim();
  if (preamble) blocks.push(preamble);

  matches.forEach((match, index) => {
    const section = match[0];
    if (!generatedResumeSections.has(section)) return;
    const start = (match.index ?? 0) + section.length;
    const end = matches[index + 1]?.index ?? normalized.length;
    const content = formatGeneratedResumeSection(
      section,
      normalized.slice(start, end),
    );
    blocks.push(`## ${section}${content ? `\n\n${content}` : ''}`);
  });

  return blocks.join('\n\n').trim();
}

export function markdownToEditorHtml(
  value: string,
  options: { splitParagraphBreaks?: boolean } = {},
): string {
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '<p></p>';
  return sanitizeRichHtml(markdownRenderer.render(normalized), {
    splitParagraphBreaks: options.splitParagraphBreaks,
  });
}

export function normalizeGeneratedContent(
  value: string,
  options: { type?: 'resume' | 'coverLetter' } = {},
): string {
  if (isRichDocument(value)) {
    return sanitizeRichDocument(value) ?? value;
  }
  const markdown =
    options.type === 'resume'
      ? normalizeGeneratedResumeMarkdown(value)
      : value;
  return serializeRichDocument(markdownToEditorHtml(markdown));
}

export function richDocumentToEditorHtml(
  value: string,
  options: {
    splitParagraphBreaks?: boolean;
    legacyImported?: boolean;
    parseMarkdown?: boolean;
  } = {},
): string {
  const html = storedHtml(value);
  if (!html) {
    return options.parseMarkdown
      ? markdownToEditorHtml(value, options)
      : plainTextToEditorHtml(value, options);
  }
  // Imported formatted files use <br> for visual resume lines. Split those
  // lines into paragraphs so TipTap input rules stay scoped to the active
  // line. Authored rich documents retain intentional hard breaks.
  return sanitizeRichHtml(html, {
    splitParagraphBreaks:
      options.splitParagraphBreaks === true &&
      (isImportedRichDocument(value) ||
        (options.legacyImported && richDocumentProvenance(value) === undefined)),
  });
}

export function richDocumentToPlainText(value: string): string {
  const html = storedHtml(value);
  if (!html) return value.replace(/\r\n?/g, '\n').trim();
  const blocks = richDocumentToBlocks(serializeRichDocument(html));
  if (!blocks?.length) return '';
  const text = blocks.map((block) => {
    const line = block.text
      .map((run) => (run.href ? `${run.text} (${run.href})` : run.text))
      .join('');
    return block.kind === 'list-item' ? `- ${line}` : line;
  });
  return text
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function richRunsToMarkdown(runs: RichTextRun[]): string {
  return runs
    .map((run) => {
      let text = run.text.replace(
        /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g,
        '\\$&',
      );
      if (run.href) {
        const destination = /[\\()<>\s]/.test(run.href)
          ? `<${run.href.replace(/[\\<>]/g, '\\$&')}>`
          : run.href;
        text = `[${text}](${destination})`;
      }
      if (run.bold) text = `**${text}**`;
      if (run.italic) text = `*${text}*`;
      if (run.strike) text = `~~${text}~~`;
      return text;
    })
    .join('')
    .trim();
}

export function richDocumentToMarkdown(value: string): string {
  const blocks = richDocumentToBlocks(value);
  if (!blocks) return value.replace(/\r\n?/g, '\n').trim();

  const listIndexes = new Map<string, number>();
  const lines: string[] = [];
  let previous: RichDocumentBlock | undefined;

  for (const block of blocks) {
    const text = richRunsToMarkdown(block.text);
    const emptyParagraph =
      block.kind === 'paragraph' && text.length === 0;
    if (previous) {
      const previousWasList = previous.kind === 'list-item';
      const currentIsList = block.kind === 'list-item';
      const separateRootLists =
        previousWasList &&
        currentIsList &&
        (block.level ?? 0) === 0 &&
        previous.listId !== block.listId;

      if (
        !emptyParagraph &&
        (!previousWasList || !currentIsList || separateRootLists)
      ) {
        lines.push('');
      }
    }

    if (block.kind === 'heading') {
      lines.push(`${'#'.repeat(block.level ?? 1)} ${text}`);
    } else if (block.kind === 'blockquote') {
      lines.push(
        ...text
          .split('\n')
          .map((line) => `> ${line}`),
      );
    } else if (block.kind === 'list-item') {
      const listKey =
        block.listId === undefined
          ? `fallback:${block.ordered ? 'ordered' : 'bullet'}:${block.level ?? 0}`
          : `list:${block.listId}`;
      const previousItemNumber = listIndexes.get(listKey);
      const itemNumber =
        previousItemNumber === undefined
          ? block.listStart ?? 1
          : previousItemNumber + 1;
      listIndexes.set(listKey, itemNumber);
      const marker = block.ordered ? `${itemNumber}.` : '-';
      const prefix = `${'  '.repeat(block.level ?? 0)}${marker} `;
      lines.push(
        ...text
          .split('\n')
          .map(
            (line, index) =>
              `${index === 0 ? prefix : ' '.repeat(prefix.length)}${line}`,
          ),
      );
    } else {
      lines.push(text);
    }
    previous = block;
  }

  return lines
    .join('\n')
    .trim();
}