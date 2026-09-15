import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import {
  Bold,
  Check,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Strikethrough,
  Undo2,
  X,
} from 'lucide-react';
import {
  richDocumentToEditorHtml,
  richDocumentToPlainText,
  serializeRichDocument,
} from '@/lib/rich-document';
import type { Generation, GenerationType } from '@workspace/api-zod';

type RichDraftEditorProps = {
  type: GenerationType;
  title: string;
  content: string;
  lastSavedAt?: string;
  conflict?: Generation;
  onSave: (content: string) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
  onUseNewer?: () => void;
  onClose: () => void;
};

const RICH_EDITOR_AUTOSAVE_DELAY_MS = 750;

type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed';

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-9 min-w-9 items-center justify-center rounded-md border px-2 text-xs font-bold transition ${
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-background text-foreground hover:bg-secondary'
      } disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

function EditorToolbar({
  editor,
  type,
}: {
  editor: Editor;
  type: GenerationType;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState(
    editor.getAttributes('link').href ?? '',
  );

  const applyLink = () => {
    const value = linkUrl.trim();
    if (!value) {
      editor.chain().focus().unsetLink().run();
      setLinkOpen(false);
      return;
    }
    if (!/^(https?:\/\/|mailto:)/i.test(value)) return;
    editor.chain().focus().setLink({ href: value }).run();
    setLinkOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Text formatting">
      <label className="sr-only" htmlFor="draft-heading-style">
        Text style
      </label>
      <select
        id="draft-heading-style"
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
          else editor.chain().focus().toggleHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 }).run();
        }}
        className="h-9 rounded-md border border-border bg-background px-2 text-xs font-bold text-foreground"
      >
        <option value="body">Body</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
      </select>
      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
      <ToolbarButton label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Strikethrough" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Numbered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Blockquote" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote className="h-4 w-4" />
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
          <Link2 className="h-4 w-4" />
        </ToolbarButton>
        {linkOpen && (
          <div className="mt-1 flex w-full max-w-full gap-2 rounded-lg border border-border bg-card p-2 shadow-xl sm:absolute sm:left-0 sm:top-11 sm:mt-0 sm:w-72">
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
              data-testid={`input-rich-editor-link-${type}`}
              placeholder="https://example.com"
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground"
            />
            <button type="button" onClick={applyLink} data-testid={`button-apply-rich-editor-link-${type}`} className="rounded-md bg-primary px-2 text-xs font-bold text-primary-foreground">
              Apply
            </button>
          </div>
        )}
      </div>
      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
      <ToolbarButton label="Undo" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
        <Undo2 className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Redo" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
        <Redo2 className="h-4 w-4" />
      </ToolbarButton>
      <ToolbarButton label="Clear formatting" onClick={() => editor.chain().focus().clearNodes().unsetAllMarks().run()}>
        <RotateCcw className="h-4 w-4" />
      </ToolbarButton>
    </div>
  );
}

export function RichDraftEditor({
  type,
  title,
  content,
  lastSavedAt: initialLastSavedAt,
  conflict,
  onSave,
  onDirtyChange,
  onUseNewer,
  onClose,
}: RichDraftEditorProps) {
  const initialHtml = useMemo(
    () =>
      richDocumentToEditorHtml(content, {
        splitParagraphBreaks: true,
      }),
    [content],
  );
  const [savedHtml, setSavedHtml] = useState(initialHtml);
  const [currentHtml, setCurrentHtml] = useState(initialHtml);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const scrollTopRef = useRef(0);
  const restoreEditorStateRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [lastSavedAt, setLastSavedAt] = useState(initialLastSavedAt);
  const currentHtmlRef = useRef(initialHtml);
  const savedHtmlRef = useRef(initialHtml);
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef<Promise<boolean> | null>(null);
  const saveLatestRef = useRef<(closeAfter?: boolean) => Promise<boolean>>(
    async () => false,
  );
  const allowUnmountSaveRef = useRef(true);
  const isDirty = currentHtml.trim() !== savedHtml.trim();
  const saving = saveStatus === 'saving';
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
      }),
    ],
    content: initialHtml,
    immediatelyRender: false,
    onUpdate: ({ editor: nextEditor }) => {
      const nextHtml = nextEditor.getHTML();
      currentHtmlRef.current = nextHtml;
      setCurrentHtml(nextHtml);
      setSaveStatus(
        nextHtml.trim() === savedHtmlRef.current.trim() ? 'saved' : 'pending',
      );
    },
    editorProps: {
      attributes: {
        class: 'tiptap rich-editor-content',
        'aria-label': `${title} rich editor`,
      },
    },
  });

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    editor?.commands.focus('start');
  }, [editor]);

  useEffect(() => {
    setLastSavedAt(initialLastSavedAt);
  }, [initialLastSavedAt]);

  const saveLatest = useCallback(
    async (closeAfter = false): Promise<boolean> => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      // A single editor must not issue two writes against the same baseline.
      // Waiting here also lets an explicit save safely finish an autosave that
      // started just before the button was pressed.
      const inFlightSave = saveInFlightRef.current;
      if (inFlightSave) {
        const didSave = await inFlightSave;
        if (!didSave) return false;
      }

      const nextHtml = currentHtmlRef.current;
      if (nextHtml.trim() === savedHtmlRef.current.trim()) {
        setSaveStatus('saved');
        if (closeAfter) {
          allowUnmountSaveRef.current = false;
          setClosePromptOpen(false);
          onClose();
        }
        return true;
      }

      setSaveStatus('saving');
      const savePromise = (async () => {
        try {
          const didSave = await onSave(serializeRichDocument(nextHtml));
          if (!didSave) {
            setLastSavedAt(undefined);
            setSaveStatus('failed');
            return false;
          }

          setLastSavedAt(new Date().toISOString());
          savedHtmlRef.current = nextHtml;
          setSavedHtml(nextHtml);
          const stillCurrent =
            currentHtmlRef.current.trim() === nextHtml.trim();
          setSaveStatus(stillCurrent ? 'saved' : 'pending');
          if (closeAfter && stillCurrent) {
            allowUnmountSaveRef.current = false;
            setClosePromptOpen(false);
            onClose();
          }
          return true;
        } catch {
          setLastSavedAt(undefined);
          setSaveStatus('failed');
          return false;
        }
      })();
      saveInFlightRef.current = savePromise;

      try {
        return await savePromise;
      } finally {
        if (saveInFlightRef.current === savePromise) {
          saveInFlightRef.current = null;
        }
      }
    },
    [onClose, onSave],
  );
  saveLatestRef.current = saveLatest;

  useEffect(() => {
    if (!isDirty) {
      setSaveStatus('saved');
      return;
    }
    if (conflict) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveLatestRef.current();
    }, RICH_EDITOR_AUTOSAVE_DELAY_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [conflict, isDirty, currentHtml, savedHtml]);

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty && !saveInFlightRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') {
        void saveLatestRef.current();
      }
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    document.addEventListener('visibilitychange', flushWhenHidden);
    window.addEventListener('pagehide', flushWhenHidden);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('pagehide', flushWhenHidden);
    };
  }, [isDirty]);

  useEffect(
    () => () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (
        allowUnmountSaveRef.current &&
        currentHtmlRef.current.trim() !== savedHtmlRef.current.trim()
      ) {
        void saveLatestRef.current();
      }
    },
    [],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (isDirty) setClosePromptOpen(true);
      else onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDirty, onClose]);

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

  if (!editor) return null;

  const reset = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    editor.commands.setContent(savedHtml, { emitUpdate: false });
    currentHtmlRef.current = savedHtml;
    setCurrentHtml(savedHtml);
    setSaveStatus('saved');
  };

  const useNewerVersion = () => {
    if (!conflict) return;
    const newerHtml = richDocumentToEditorHtml(conflict.content, {
      splitParagraphBreaks: true,
    });
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    editor.commands.setContent(newerHtml, { emitUpdate: false });
    currentHtmlRef.current = newerHtml;
    savedHtmlRef.current = newerHtml;
    setSavedHtml(newerHtml);
    setCurrentHtml(newerHtml);
    setLastSavedAt(undefined);
    setSaveStatus('saved');
    setClosePromptOpen(false);
    onUseNewer?.();
  };

  const requestClose = () => {
    if (isDirty) setClosePromptOpen(true);
    else {
      allowUnmountSaveRef.current = false;
      onClose();
    }
  };

  const save = (closeAfter = false) => {
    void saveLatest(closeAfter);
  };

  const statusLabel =
    saveStatus === 'saving'
      ? 'Saving…'
      : saveStatus === 'failed'
        ? 'Save failed'
        : saveStatus === 'pending'
          ? 'Changes pending'
          : 'Saved';
  const formattedLastSavedAt = (() => {
    if (!lastSavedAt) return 'Last saved: unavailable';
    const timestamp = new Date(lastSavedAt);
    if (Number.isNaN(timestamp.getTime())) return 'Last saved: unavailable';
    return `Last saved ${timestamp.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })}`;
  })();

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[70] flex h-[100dvh] w-screen flex-col bg-background text-foreground'
          : 'fixed inset-0 z-[70] flex h-[100dvh] w-screen items-center justify-center bg-foreground/35 p-4 text-foreground backdrop-blur-sm sm:p-8'
      }
      data-testid={`rich-editor-${type}`}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${title} rich editor`}
        className={
          isFullscreen
            ? 'relative flex h-full w-full flex-col bg-background'
            : 'relative flex max-h-[calc(100dvh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl'
        }
      >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-3 sm:px-7">
        <div className="min-w-0 flex-1">
          <p className="label-caps">Rich editor</p>
          <h2 className="truncate font-serif text-xl font-semibold sm:text-2xl">{title}</h2>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          <span
            className={`rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] ${
              saveStatus === 'failed'
                ? 'bg-destructive/10 text-destructive'
                : saveStatus === 'saved'
                  ? 'bg-primary/10 text-primary'
                  : 'bg-accent/15 text-accent'
            }`}
            data-testid={`rich-editor-save-status-${type}`}
            aria-live="polite"
          >
            {statusLabel}
          </span>
          <span
            className="text-right text-[11px] font-semibold text-muted-foreground"
            data-testid={`rich-editor-last-saved-${type}`}
            aria-label={formattedLastSavedAt}
          >
            {formattedLastSavedAt}
          </span>
          <button
            type="button"
            onClick={() => {
              scrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
              restoreEditorStateRef.current = true;
              setIsFullscreen((current) => !current);
            }}
            aria-expanded={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen editor' : 'Expand editor to fullscreen'}
            title={isFullscreen ? 'Exit fullscreen editor' : 'Expand editor to fullscreen'}
            data-testid={`button-toggle-fullscreen-rich-editor-${type}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-bold text-foreground transition hover:bg-secondary"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">
              {isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            </span>
          </button>
          <button type="button" onClick={requestClose} aria-label="Close editor" title="Close editor" data-testid={`button-close-rich-editor-${type}`} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border text-muted-foreground transition hover:bg-secondary hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>
      <div className="shrink-0 border-b border-border bg-background px-4 py-3 sm:px-7">
        <EditorToolbar editor={editor} type={type} />
      </div>
      {conflict && (
        <div
          role="alert"
          aria-live="polite"
          data-testid={`rich-editor-conflict-${type}`}
          className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-foreground sm:px-7"
        >
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">
                This saved {type === 'resume' ? 'resume' : 'cover letter'} changed in another browser tab.
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Your current edits are still here. Review the newer version below before choosing whether to use it.
              </p>
            </div>
            <button
              type="button"
              onClick={useNewerVersion}
              data-testid={`button-use-newer-rich-editor-${type}`}
              className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90"
            >
              Use newer saved version
            </button>
          </div>
          <div
            data-testid={`rich-editor-newer-preview-${type}`}
            className="mx-auto mt-3 max-w-4xl rounded-lg border border-border bg-card p-3 text-sm leading-6 text-foreground"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Newer saved version
            </p>
            <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words">
              {richDocumentToPlainText(conflict.content)}
            </pre>
          </div>
        </div>
      )}
      <main
        ref={scrollContainerRef}
        data-testid={`rich-editor-${type}-scroll`}
        className={
          isFullscreen
            ? 'min-h-0 flex-1 overflow-y-auto bg-muted/30 px-4 py-5 sm:px-10 sm:py-8'
            : 'rich-draft-editor-scroll min-h-0 flex-1 bg-muted/30 px-4 py-3 sm:px-8'
        }
      >
        <div className="mx-auto min-h-full max-w-4xl rounded-xl border border-border bg-card shadow-sm">
          <EditorContent
            editor={editor}
            className={
              isFullscreen
                ? 'p-5 sm:p-10'
                : 'p-5 sm:p-7'
            }
          />
        </div>
      </main>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-4 py-3 sm:px-7">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <p>
            {type === 'resume' ? 'Resume' : 'Cover letter'} · Changes autosave
            locally after you pause.
          </p>
          {saveStatus === 'failed' && (
            <button
              type="button"
              onClick={() => void saveLatestRef.current()}
              data-testid={`button-retry-rich-editor-${type}`}
              className="font-bold text-destructive underline underline-offset-2 hover:no-underline"
            >
              Retry save
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={reset} disabled={!isDirty || saving} data-testid={`button-reset-rich-editor-${type}`} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground transition hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40">
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
          <button type="button" onClick={() => save()} disabled={!isDirty || saving} data-testid={`button-save-rich-editor-${type}`} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40">
            <Save className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Save changes'}
          </button>
          <button type="button" onClick={requestClose} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground transition hover:bg-secondary">
            Done <Check className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>
      </section>
      {closePromptOpen && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-foreground/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="rich-editor-close-title" data-testid={`rich-editor-close-dialog-${type}`}>
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl">
            <h3 id="rich-editor-close-title" className="font-serif text-xl font-semibold">Save your changes?</h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">You have unsaved formatting or text changes.</p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setClosePromptOpen(false)} data-testid={`button-keep-editing-${type}`} className="rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground hover:bg-secondary">Keep editing</button>
              <button type="button" onClick={() => save(true)} disabled={saving} data-testid={`button-save-and-close-${type}`} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50">Save and close</button>
              <button type="button" onClick={() => { allowUnmountSaveRef.current = false; onClose(); }} data-testid={`button-discard-rich-editor-${type}`} className="rounded-lg border border-destructive/30 px-3 py-2 text-xs font-bold text-destructive hover:bg-destructive/10">Discard changes</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}