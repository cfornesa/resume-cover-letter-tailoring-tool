export const RICH_DOCUMENT_PREFIX = '<!-- draftline-rich-document:v1 -->';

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

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, '');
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

function inlineMarkdown(value: string): string {
  return value
    .replace(
      /<a\b[^>]*href=(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
      (_, _quote, href, label) => `[${stripTags(label).trim()}](${href})`,
    )
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<(s|strike|del)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|#x27);/gi, decodeHtml)
    .trim();
}

export function richDocumentToMarkdown(value: string): string {
  const html = storedHtml(value);
  if (!html) return value.replace(/\r\n?/g, '\n').trim();

  const markdown = html
    .replace(
      /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_, level, content) => `${'#'.repeat(Number(level))} ${inlineMarkdown(content)}\n\n`,
    )
    .replace(
      /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi,
      (_, content) =>
        inlineMarkdown(content)
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n') + '\n\n',
    )
    .replace(
      /<ol\b[^>]*>([\s\S]*?)<\/ol>/gi,
      (_, content) => {
        let index = 0;
        return `${content.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match: string, item: string) => {
          index += 1;
          return `${index}. ${inlineMarkdown(item)}\n`;
        })}\n`;
      },
    )
    .replace(
      /<ul\b[^>]*>([\s\S]*?)<\/ul>/gi,
      (_, content) =>
        `${content.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match: string, item: string) => `- ${inlineMarkdown(item)}\n`)}\n`,
    )
    .replace(
      /<p\b[^>]*>([\s\S]*?)<\/p>/gi,
      (_, content) => `${inlineMarkdown(content)}\n\n`,
    );

  return markdown
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}