import { defaultKeymap } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorState, StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { memo, useEffect, useMemo, useRef, type ReactElement } from "react";
import { highlightCode, isLargeCodeSource } from "./code-highlighter.js";
import { jsxCodeParser } from "./jsx-code-parser.js";
import { viewportCodeHighlighting } from "./viewport-code-highlighting.js";
import { documentCodeHighlighting, documentCodeHighlightStyle } from "../editor/document-code-editor-theme.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { mermaidLanguageDescription } from "../editor/cm/mermaid-language.js";
import "./agent-markdown.css";

// CodeMirror's viewport and long-line gaps bound DOM size without truncating source.
const sourceTheme = EditorView.theme({
  "&": { backgroundColor: "var(--app-muted)", color: "var(--app-foreground)", fontSize: "var(--app-font-size-body)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { maxHeight: "var(--app-code-block-max-height)", overflow: "auto", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.55" },
  ".cm-content": { padding: "8px 0" },
  ".cm-line": { padding: "0 9px" },
  ".cm-selectionBackground": { backgroundColor: "var(--app-selection)" },
});

export const CodeSourceView = memo(function CodeSourceView({ source, language }: { source: string; language: string }): ReactElement {
  const large = isLargeCodeSource(source);
  const htmlSource = language.toLowerCase() === "html" || language.toLowerCase() === "htm";
  const highlighted = useMemo(() => large || htmlSource ? "" : highlightCode(source, language), [large, htmlSource, source, language]);
  return large || htmlSource ? <VirtualCodeSource source={source} language={language} /> : (
    <pre className="agent-code-source m-0 max-h-[var(--app-code-block-max-height)] overflow-auto bg-[var(--app-muted)] p-2 font-mono text-[length:var(--app-font-size-control)]">
      <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
    </pre>
  );
});

function VirtualCodeSource({ source, language }: { source: string; language: string }): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const isDark = useResolvedThemeMode() === "dark";
  const editor = useRef<EditorView | null>(null);
  const previous = useRef("");
  useEffect(() => {
    const next = source.replace(/\r?\n$/u, "");
    const before = previous.current;
    previous.current = next;
    const view = editor.current;
    if (!view || next === before) return;
    const append = next.startsWith(before);
    const from = append ? view.state.doc.length : 0;
    const insert = view.state.toText(append ? next.slice(before.length) : next);
    // The streaming scroll observer owns tail following. EditorView.scrollIntoView
    // would also move the outer conversation when this block is offscreen.
    view.dispatch({ changes: { from, to: view.state.doc.length, insert } });
  }, [source]);
  useEffect(() => {
    if (host.current === null) return;
    const htmlSource = /^(html|htm)$/iu.test(language);
    const jsx = jsxCodeParser(language);
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: previous.current, extensions: [
      sourceTheme, EditorState.readOnly.of(true), EditorView.editable.of(false), keymap.of(defaultKeymap),
      // Default scrollIntoView walks scrollable ancestors, including the whole
      // conversation. Following streamed code must only move the inner scroller.
      EditorView.scrollHandler.of((editor, _range, options) => {
        if (options.y !== "end") return false;
        editor.scrollDOM.scrollTop = editor.scrollDOM.scrollHeight;
        return true;
      }),
      documentCodeHighlighting(isDark), EditorView.theme({}, { dark: isDark }),
      ...(htmlSource ? [html()] : []),
      ...(jsx ? [viewportCodeHighlighting(jsx, documentCodeHighlightStyle(isDark))] : []),
      EditorView.contentAttributes.of({ "aria-label": "代码源码", "aria-readonly": "true", tabindex: "0" }),
    ] }) });
    editor.current = view;
    let disposed = false;
    const languageName = /^(ps|ps1|pwsh)$/iu.test(language) ? "powershell" : language;
    const description = htmlSource || jsx ? null : languageName.toLowerCase() === "mermaid" ? mermaidLanguageDescription : LanguageDescription.matchLanguageName(languages, languageName, false)
      ?? LanguageDescription.matchFilename(languages, `source.${languageName}`);
    if (description !== null) {
      void description.load().then(support => {
        if (disposed) return;
        const highlighter = viewportCodeHighlighting(support.language.parser, documentCodeHighlightStyle(isDark));
        view.dispatch({ effects: StateEffect.appendConfig.of(highlighter) });
      }).catch((error: unknown) => {
        // Keep the readable/copyable source if a language chunk cannot load.
        console.warn("Unable to load code source language", language, error);
      });
    }
    return () => { disposed = true; editor.current = null; view.destroy(); };
  }, [language, isDark]);
  return <div ref={host} className="min-w-0 overflow-hidden bg-[var(--app-muted)]" data-virtual-code-source />;
}
