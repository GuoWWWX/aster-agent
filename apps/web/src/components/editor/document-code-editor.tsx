import { parseLineRangeFragment } from "@agent/markdown";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { bracketMatching, foldGutter, indentOnInput } from "@codemirror/language";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as codeMirrorPlaceholder,
  rectangularSelection,
} from "@codemirror/view";
import { useEffect, useRef, type ReactElement } from "react";

import type { SidebarFileRevealRequest } from "../../features/workspace/sidebar/sidebar-workspace-types.js";
import { revealHighlightExtension, setRevealHighlightEffect } from "./cm/reveal-highlight.js";
import { documentCodeEditorTheme } from "./document-code-editor-theme.js";
import "./document-code-editor.css";

export type DocumentCodeLanguage =
  | "css"
  | "html"
  | "java"
  | "javascript"
  | "json"
  | "markdown"
  | "plain"
  | "typescript";

type DocumentCodeEditorProps = {
  ariaLabel: string;
  className?: string;
  isDark: boolean;
  language: DocumentCodeLanguage;
  onChange: (value: string) => void;
  onSave?: () => void;
  placeholder?: string;
  readOnly?: boolean;
  revealRequest?: SidebarFileRevealRequest | null | undefined;
  value: string;
};

const externalUpdate = Annotation.define<boolean>();

function createFoldMarker(open: boolean): HTMLElement {
  const marker = document.createElement("span");
  marker.className = "document-code-editor__fold-marker";
  marker.dataset.open = String(open);
  marker.setAttribute("aria-hidden", "true");
  return marker;
}

function languageExtension(language: DocumentCodeLanguage): Extension {
  switch (language) {
    case "css":
      return css();
    case "html":
      return html();
    case "java":
      return java();
    case "javascript":
      return javascript({ jsx: true });
    case "json":
      return json();
    case "markdown":
      return markdown();
    case "typescript":
      return javascript({ jsx: true, typescript: true });
    case "plain":
      return [];
  }
}

export function DocumentCodeEditor({
  ariaLabel,
  className = "",
  isDark,
  language,
  onChange,
  onSave,
  placeholder,
  readOnly = false,
  revealRequest = null,
  value,
}: DocumentCodeEditorProps): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lastAppliedRevealIdRef = useRef<number | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const initialValueRef = useRef(value);
  const initialLanguageRef = useRef(language);
  const initialThemeRef = useRef(isDark);
  const languageCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());

  useEffect(() => {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
  }, [onChange, onSave]);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter({ markerDOM: createFoldMarker }),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      highlightActiveLine(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            if (readOnly) return true;
            onSaveRef.current?.();
            return onSaveRef.current !== undefined;
          },
        },
      ]),
      EditorView.contentAttributes.of({ "aria-label": ariaLabel, "aria-readonly": String(readOnly) }),
      revealHighlightExtension,
      languageCompartmentRef.current.of(languageExtension(initialLanguageRef.current)),
      themeCompartmentRef.current.of(documentCodeEditorTheme(initialThemeRef.current)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(externalUpdate))) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
    ];
    if (placeholder !== undefined) extensions.push(codeMirrorPlaceholder(placeholder));

    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: initialValueRef.current, extensions }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaLabel, placeholder, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null || view.state.doc.toString() === value) return;
    view.dispatch({
      annotations: externalUpdate.of(true),
      changes: { from: 0, to: view.state.doc.length, insert: value },
    });
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: languageCompartmentRef.current.reconfigure(languageExtension(language)),
    });
  }, [language]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeCompartmentRef.current.reconfigure(documentCodeEditorTheme(isDark)),
    });
  }, [isDark]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null || revealRequest === null || lastAppliedRevealIdRef.current === revealRequest.requestId) {
      return;
    }
    const lineRange = revealRequest.reveal.startLine !== undefined
      ? {
          startLine: revealRequest.reveal.startLine,
          endLine: revealRequest.reveal.endLine ?? revealRequest.reveal.startLine,
        }
      : revealRequest.reveal.fragment !== undefined
        ? parseLineRangeFragment(revealRequest.reveal.fragment)
        : null;
    lastAppliedRevealIdRef.current = revealRequest.requestId;
    if (lineRange === null) return;

    const totalLines = view.state.doc.lines;
    const startLine = Math.min(Math.max(1, lineRange.startLine), totalLines);
    const endLine = Math.min(Math.max(startLine, lineRange.endLine), totalLines);
    const from = view.state.doc.line(startLine).from;
    const to = view.state.doc.line(endLine).to;
    view.dispatch({
      selection: { anchor: from },
      effects: [
        EditorView.scrollIntoView(from, { y: "center" }),
        ...(to > from ? [setRevealHighlightEffect.of({ from, to })] : []),
      ],
    });
    if (revealTimerRef.current !== null) globalThis.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = globalThis.setTimeout(() => {
      revealTimerRef.current = null;
      viewRef.current?.dispatch({ effects: setRevealHighlightEffect.of(null) });
    }, 2400);
  }, [revealRequest, value]);

  useEffect(() => () => {
    if (revealTimerRef.current !== null) {
      globalThis.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  return <div className={`document-code-editor ${className}`.trim()} ref={hostRef} />;
}
