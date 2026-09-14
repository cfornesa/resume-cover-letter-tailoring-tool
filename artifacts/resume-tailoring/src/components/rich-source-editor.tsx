import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import {
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
} from 'lucide-react';
import {
  richDocumentToEditorHtml,
  serializeRichDocument,
} from '@/lib/rich-document';

type RichSourceEditorProps = {
  content: string;
  label: string;
  testId: string;
  onChange: (content: string) => void;
};

function supportedHref(value: string): boolean {
  const href = value.trim();
  if (!/^(?:https?:\/\/|mailto:)/i.test(href)) return false;
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function ToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-1.5 text-xs font-bold transition ${
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-background text-foreground hover:bg-secondary'
      }`}
    >
      {children}
    </button>
  );
}

function SourceToolbar({ editor }: { editor: Editor }) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');

  const applyLink = () => {
    const value = linkUrl.trim();
    if (!value) {
      editor.chain().focus().unsetLink().run();
      setLinkOpen(false);
      return;
    }
    if (!supportedHref(value)) return;
    editor.chain().focus().setLink({ href: value }).run();
    setLinkOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Source formatting">
      <label className="sr-only" htmlFor="source-heading-style">
        Text style
      </label>
      <select
        id="source-heading-style"
        aria-label="Text style"
        value={
          editor.isActive('heading', { level: 1 })
            ? 'h1'
            : editor.isActive('heading', { level: 2 })
              ? 'h2'
              : editor.isActive('heading', { level: 3 })
                ? 'h3'
                : 'body'
        }
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'body') editor.chain().focus().setParagraph().run();
          else {
            editor
              .chain()
              .focus()
              .toggleHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 })
              .run();
          }
        }}
        className="h-8 rounded-md border border-border bg-background px-2 text-xs font-bold text-foreground"
      >
        <option value="body">Body</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
      </select>
      <ToolbarButton label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold className="h-3.5 w-3.5" />
      </ToolbarButton>
      <ToolbarButton label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic className="h-3.5 w-3.5" />
      </ToolbarButton>
      <ToolbarButton label="Strikethrough" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough className="h-3.5 w-3.5" />
      </ToolbarButton>
      <ToolbarButton label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List className="h-3.5 w-3.5" />
      </ToolbarButton>
      <ToolbarButton label="Numbered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered className="h-3.5 w-3.5" />
      </ToolbarButton>
      <ToolbarButton label="Blockquote" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote className="h-3.5 w-3.5" />
      </ToolbarButton>
      <div className="relative">
        <ToolbarButton
          label="Add or edit link"
          active={editor.isActive('link')}
          onClick={() => {
            setLinkUrl(editor.getAttributes('link').href ?? '');
            setLinkOpen((current) => !current);
          }}
        >
          <Link2 className="h-3.5 w-3.5" />
        </ToolbarButton>
        {linkOpen && (
          <div className="absolute left-0 top-10 z-10 flex w-72 gap-2 rounded-lg border border-border bg-card p-2 shadow-xl">
            <input
              autoFocus
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyLink();
                }
                if (event.key === 'Escape') setLinkOpen(false);
              }}
              aria-label="Link URL"
              placeholder="https://example.com"
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground"
            />
            <button
              type="button"
              onClick={applyLink}
              className="rounded-md bg-primary px-2 text-xs font-bold text-primary-foreground"
            >
              Apply
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function RichSourceEditor({
  content,
  label,
  testId,
  onChange,
}: RichSourceEditorProps) {
  const initialHtml = useMemo(() => richDocumentToEditorHtml(content), [content]);
  const lastAppliedContentRef = useRef(content);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: false,
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        validate: supportedHref,
      }),
    ],
    content: initialHtml,
    immediatelyRender: false,
    onUpdate: ({ editor: nextEditor }) => {
      const nextContent = serializeRichDocument(nextEditor.getHTML());
      lastAppliedContentRef.current = nextContent;
      onChange(nextContent);
      const safeHtml = richDocumentToEditorHtml(nextContent);
      if (safeHtml !== nextEditor.getHTML()) {
        nextEditor.commands.setContent(safeHtml, { emitUpdate: false });
      }
    },
    editorProps: {
      attributes: {
        class: 'tiptap rich-editor-content min-h-36',
        'aria-label': label,
      },
    },
  });

  useEffect(() => {
    if (!editor || content === lastAppliedContentRef.current) return;
    const nextHtml = richDocumentToEditorHtml(content);
    editor.commands.setContent(nextHtml, { emitUpdate: false });
    lastAppliedContentRef.current = content;
  }, [content, editor]);

  if (!editor) return null;
  return (
    <div
      data-testid={testId}
      className="overflow-hidden rounded-xl border border-dashed border-primary/25 bg-background/65"
    >
      <div className="border-b border-border/70 px-3 py-2">
        <SourceToolbar editor={editor} />
      </div>
      <EditorContent editor={editor} className="min-h-36 p-4 text-sm leading-6" />
      <p className="border-t border-border/60 px-4 py-2 text-[11px] leading-5 text-muted-foreground">
        Paste rich text from a document, or type plain text. Links are limited to HTTP(S) and email addresses.
      </p>
    </div>
  );
}