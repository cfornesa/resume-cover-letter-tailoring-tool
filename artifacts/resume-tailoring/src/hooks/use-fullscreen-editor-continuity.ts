import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { Editor } from '@tiptap/react';

type FullscreenEditorContinuityOptions = {
  editor: Editor | null;
  scrollContainerRef: RefObject<HTMLElement | null>;
};

type EditorSelection = {
  from: number;
  to: number;
};

export function useFullscreenEditorContinuity({
  editor,
  scrollContainerRef,
}: FullscreenEditorContinuityOptions) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const scrollTopRef = useRef(0);
  const selectionRef = useRef<EditorSelection | null>(null);
  const restoreEditorStateRef = useRef(false);

  useLayoutEffect(() => {
    if (!editor || !restoreEditorStateRef.current) return;
    restoreEditorStateRef.current = false;

    const restoreEditorState = () => {
      const scrollContainer = scrollContainerRef.current;
      if (scrollContainer) {
        const maxScrollTop = Math.max(
          0,
          scrollContainer.scrollHeight - scrollContainer.clientHeight,
        );
        scrollContainer.scrollTop = Math.min(scrollTopRef.current, maxScrollTop);
      }
      editor.commands.focus(undefined, { scrollIntoView: false });
      const selection = selectionRef.current;
      if (selection) {
        const maxPosition = editor.state.doc.content.size;
        const from = Math.min(Math.max(selection.from, 0), maxPosition);
        const to = Math.min(Math.max(selection.to, 0), maxPosition);
        editor.commands.setTextSelection({
          from: Math.min(from, to),
          to: Math.max(from, to),
        });
      }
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
  }, [editor, isFullscreen, scrollContainerRef]);

  useEffect(() => {
    if (!isFullscreen) return;
    const appRoot = document.getElementById('root');
    if (!appRoot) return;
    const wasInert = appRoot.hasAttribute('inert');
    appRoot.setAttribute('inert', '');
    return () => {
      if (!wasInert) appRoot.removeAttribute('inert');
    };
  }, [isFullscreen]);

  const toggleFullscreen = useCallback(() => {
    scrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
    if (editor) {
      const { from, to } = editor.state.selection;
      selectionRef.current = { from, to };
    }
    restoreEditorStateRef.current = true;
    setIsFullscreen((current) => !current);
  }, [editor, scrollContainerRef]);

  return { isFullscreen, toggleFullscreen };
}