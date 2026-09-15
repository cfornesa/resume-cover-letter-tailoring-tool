import {
  useCallback,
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

export function useFullscreenEditorContinuity({
  editor,
  scrollContainerRef,
}: FullscreenEditorContinuityOptions) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const scrollTopRef = useRef(0);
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

  const toggleFullscreen = useCallback(() => {
    scrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
    restoreEditorStateRef.current = true;
    setIsFullscreen((current) => !current);
  }, [scrollContainerRef]);

  return { isFullscreen, toggleFullscreen };
}