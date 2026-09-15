import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import {
  Bold,
  Maximize2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minimize2,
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
  legacyImported?: boolean;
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
      <div className="relative w-full sm:w-auto">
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
          <div className="mt-1 flex w-full max-w-full gap-2 rounded-lg border border-border bg-card p-2 shadow-xl sm:absolute sm:left-0 sm:top-10 sm:mt-0 sm:w-72">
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
  legacyImported = false,
}: RichSourceEditorProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef(0);
  const restoreEditorStateRef = useRef(false);
  const initialHtml = useMemo(
    () =>
      richDocumentToEditorHtml(content, {
        splitParagraphBreaks: true,
        legacyImported,
      }),
    [content, legacyImported],
  );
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
        class: 'tiptap rich-editor-content rich-source-editor-content',
        'aria-label': label,
      },
    },
  });

  useEffect(() => {
    if (!editor || content === lastAppliedContentRef.current) return;
    const nextHtml = richDocumentToEditorHtml(content, {
      splitParagraphBreaks: true,
      legacyImported,
    });
    editor.commands.setContent(nextHtml, { emitUpdate: false });
    lastAppliedContentRef.current = content;
  }, [content, editor, legacyImported]);

  useEffect(() => {
    if (!isFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isFullscreen]);

  useLayoutEffect(() => {
    if (!editor || !restoreEditorStateRef.current) return;
    restoreEditorStateRef.current = false;

    const scrollContainer = scrollContainerRef.current;
    const restoreEditorState = () => {
      if (scrollContainer) {
        const maxScrollTop = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight,
        );
        scrollContainer.scrollTop = Math.min(scrollTopRef.current, maxScrollTop);
      }
      editor.commands.focus(undefined, { scrollIntoView: false });
      if (scrollContainer) {
        const maxScrollTop = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight,
        );
        scrollContainer.scrollTop = Math.min(scrollTopRef.current, maxScrollTop);
      }
    };

    restoreEditorState();
    const frame = window.requestAnimationFrame(restoreEditorState);
    return () => window.cancelAnimationFrame(frame);
  }, [editor, isFullscreen]);

  const toggleFullscreen = () => {
    scrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
    restoreEditorStateRef.current = true;
    setIsFullscreen((current) => !current);
  };

  if (!editor) return null;
  return (
    <div
      data-testid={testId}
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? `${label} rich editor` : undefined}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[70] flex h-[100dvh] w-screen flex-col bg-background text-foreground'
          : 'overflow-hidden rounded-xl border border-dashed border-primary/25 bg-background/65'
      }
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <SourceToolbar editor={editor} />
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-expanded={isFullscreen}
          aria-label={isFullscreen ? 'Exit fullscreen editor' : 'Expand editor to fullscreen'}
          data-testid={`${testId}-fullscreen-toggle`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-bold text-foreground transition hover:bg-secondary"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">
            {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </span>
        </button>
      </div>
      <div
        ref={scrollContainerRef}
        data-testid={`${testId}-scroll`}
        className={
          isFullscreen
            ? 'min-h-0 flex-1 overflow-y-auto bg-muted/30 px-4 py-5 sm:px-10 sm:py-8'
            : 'rich-source-editor-scroll'
        }
      >
        <EditorContent
          editor={editor}
          className={
            isFullscreen
              ? 'mx-auto min-h-full max-w-4xl rounded-xl border border-border bg-card p-5 text-sm leading-6 shadow-sm sm:p-10'
              : 'p-4 text-sm leading-6'
          }
        />
      </div>
      <p className="shrink-0 border-t border-border/60 px-4 py-2 text-[11px] leading-5 text-muted-foreground">
        Paste rich text from a document, or type plain text. Links are limited to HTTP(S) and email addresses.
      </p>
    </div>
  );
}