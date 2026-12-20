import { EditorView } from "@codemirror/view";
import { act } from "react";

/** Queries the chat composer contentDOM (`[aria-label="输入任务"]`) inside `root`. */
export function findComposerInput(root: ParentNode): HTMLElement {
  const input = root.querySelector<HTMLElement>('[aria-label="输入任务"]');
  if (input === null) throw new Error('Expected composer input with aria-label="输入任务"');
  return input;
}

/** Resolves the mounted CodeMirror EditorView for a composer input element. */
export function getComposerView(element: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(element);
  if (view === null) throw new Error("Expected CodeMirror EditorView for composer input");
  return view;
}

/** Reads the raw Markdown text stored in the composer EditorView. */
export function getComposerValue(element: HTMLElement): string {
  return getComposerView(element).state.doc.toString();
}

/** Reads the active placeholder text exposed via contentAttributes or CodeMirror's placeholder widget. */
export function getComposerPlaceholder(element: HTMLElement): string {
  return element.getAttribute("data-placeholder") ?? element.querySelector(".cm-placeholder")?.textContent ?? "";
}

/** Replaces the composer document text cleanly through CodeMirror transactions inside `act`. */
export function setComposerValue(element: HTMLElement, value: string, caret = value.length): void {
  const view = getComposerView(element);
  act(() => {
    view.dispatch({
      changes: { from: 0, insert: value, to: view.state.doc.length },
      selection: { anchor: Math.max(0, Math.min(caret, value.length)) },
    });
  });
}

/** Updates the composer selection range cleanly inside `act`. */
export function setComposerSelection(element: HTMLElement, anchor: number, head = anchor): void {
  const view = getComposerView(element);
  const max = view.state.doc.length;
  act(() => {
    view.dispatch({
      selection: {
        anchor: Math.max(0, Math.min(anchor, max)),
        head: Math.max(0, Math.min(head, max)),
      },
    });
  });
}
