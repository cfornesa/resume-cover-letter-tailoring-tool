export const RICH_DOCUMENT_PREFIX = '<!-- draftline-rich-document:v1 -->';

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
      text: RichTextRun[];
    };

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

export function serializeRichDocument(html: string): string {
  return `${RICH_DOCUMENT_PREFIX}\n${html.trim()}`;
}

function storedHtml(value: string): string | undefined {
  if (!isRichDocument(value)) return undefined;
  return value.trimStart().slice(RICH_DOCUMENT_PREFIX.length).trim();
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
  return value && /^(?:https?:\/\/|mailto:)/i.test(value) ? value : undefined;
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
      previous.href === run.href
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
  for (const child of node.children) {
    if (typeof child === 'string' || child.tag !== 'li') continue;
    const inline = inlineChildren(child);
    blocks.push({
      kind: 'list-item',
      ordered,
      level,
      listId,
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

export function plainTextToEditorHtml(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '<p></p>';
  return normalized
    .split(/\n{2,}/)
    .map((paragraph) => {
      const lines = paragraph.split('\n').map(escapeHtml).join('<br>');
      return `<p>${lines}</p>`;
    })
    .join('');
}

export function richDocumentToEditorHtml(value: string): string {
  return storedHtml(value) ?? plainTextToEditorHtml(value);
}

export function richDocumentToPlainText(value: string): string {
  const html = storedHtml(value);
  if (!html) return value.replace(/\r\n?/g, '\n').trim();

  const text = html
    .replace(/<a\b[^>]*href=(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, '$3 ($2)')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(?:p|h[1-6]|li|blockquote|div|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|#x27);/gi, decodeHtml);

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function richRunsToMarkdown(runs: RichTextRun[]): string {
  return runs
    .map((run) => {
      let text = run.text;
      if (run.href) text = `[${text}](${run.href})`;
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
    if (previous) {
      const previousWasList = previous.kind === 'list-item';
      const currentIsList = block.kind === 'list-item';
      const separateRootLists =
        previousWasList &&
        currentIsList &&
        (block.level ?? 0) === 0 &&
        previous.listId !== block.listId;

      if (!previousWasList || !currentIsList || separateRootLists) {
        lines.push('');
      }
    }

    const text = richRunsToMarkdown(block.text);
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
      const itemNumber = (listIndexes.get(listKey) ?? 0) + 1;
      listIndexes.set(listKey, itemNumber);
      const marker = block.ordered ? `${itemNumber}.` : '-';
      lines.push(`${'  '.repeat(block.level ?? 0)}${marker} ${text}`);
    } else {
      lines.push(text);
    }
    previous = block;
  }

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}