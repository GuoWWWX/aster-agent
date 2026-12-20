import { EditorView } from "@codemirror/view";
import { useLayoutEffect, useRef, type RefObject } from "react";

type ScrollPosition = { top: number; left: number; following: boolean };

/** Keep output at its tail, preserving a reader's position even when Markdown replaces its DOM. */
export function useStreamingScroll(
  hostRef: RefObject<HTMLElement | null>,
  revision: string,
  streaming: boolean,
): void {
  const positions = useRef(new Map<string, ScrollPosition>());
  const wasStreaming = useRef(false);
  const followRef = useRef(false);
  const synchronizeRef = useRef<(() => void) | null>(null);
  const trackedCountRef = useRef(0);

  useLayoutEffect(() => {
    followRef.current = streaming || wasStreaming.current;
    wasStreaming.current = streaming;
  }, [revision, streaming]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null || (!streaming && !followRef.current && positions.current.size === 0)) {
      synchronizeRef.current = null;
      trackedCountRef.current = 0;
      return;
    }
    const tracked = new Map<HTMLElement, ScrollPosition>();
    let frame: number | undefined;
    const synchronize = (): void => {
      frame = undefined;
      const follow = followRef.current;
      const elements = [...host.querySelectorAll<HTMLElement>("pre:not([hidden]), .cm-scroller")];
      // A completed HTML fence becomes a preview and loses its source scroller.
      // Count cards as well so the next fence keeps its own reading position.
      const cards = [...host.querySelectorAll(".agent-markdown__code-block, .agent-markdown__mermaid")];
      for (const element of tracked.keys()) {
        if (!elements.includes(element)) { resize.unobserve(element); tracked.delete(element); }
      }
      elements.forEach((element, index) => {
        const known = tracked.has(element);
        const card = element.closest(".agent-markdown__code-block, .agent-markdown__mermaid");
        const key = card === null ? `output:${index}` : `code:${cards.indexOf(card)}`;
        const saved = positions.current.get(key);
        const position = saved ?? { top: element.scrollTop, left: element.scrollLeft, following: true };
        tracked.set(element, position);
        positions.current.set(key, position);
        if (!known) resize.observe(element);
        const editor = element.classList.contains("cm-scroller") ? EditorView.findFromDOM(element) : null;
        if (follow && position.following) {
          if (editor && !known) editor.dispatch({ effects: EditorView.scrollIntoView(editor.state.doc.length, { y: "end" }) });
          // The virtual spacer can grow once line heights have been measured.
          element.scrollTop = element.scrollHeight;
        } else if (!known && saved !== undefined) element.scrollTop = position.top;
        if (!known && editor !== null) editor.requestMeasure();
        if (!known) element.scrollLeft = position.left;
        position.top = element.scrollTop;
        position.left = element.scrollLeft;
      });
      trackedCountRef.current = tracked.size;
    };
    const schedule = (): void => { frame ??= window.requestAnimationFrame(synchronize); };
    const resize = new ResizeObserver(schedule);
    const mutations = new MutationObserver(schedule);
    const onScroll = (event: Event): void => {
      const element = event.target as HTMLElement;
      const position = tracked.get(element);
      if (position === undefined) return;
      // Ignore the scroll event queued by our own restoration/follow operation.
      if (position.top === element.scrollTop && position.left === element.scrollLeft) return;
      // CodeMirror can scroll back by its bottom padding while measuring the
      // newly appended line. Keep following until the reader actually moves up.
      const correcting = element.classList.contains("cm-scroller") && position.following && element.scrollTop >= position.top - 8;
      position.top = element.scrollTop;
      position.left = element.scrollLeft;
      position.following = correcting || element.scrollHeight - element.clientHeight - element.scrollTop <= 4;
    };
    synchronizeRef.current = () => {
      // A React revision already includes the mutations from this commit.
      // Keep the observer for editor/preview changes outside React.
      mutations.takeRecords();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      synchronize();
    };
    host.addEventListener("scroll", onScroll, true);
    mutations.observe(host, { childList: true, subtree: true, characterData: true });
    return () => {
      synchronizeRef.current = null;
      trackedCountRef.current = 0;
      host.removeEventListener("scroll", onScroll, true);
      mutations.disconnect();
      resize.disconnect();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [hostRef, streaming]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const synchronize = synchronizeRef.current;
    if (host === null || synchronize === null) return;
    if (
      trackedCountRef.current === 0
      && host.getElementsByTagName("pre").length === 0
      && host.querySelector(".cm-scroller") === null
    ) {
      return;
    }
    synchronize();
  }, [hostRef, revision, streaming]);
}
