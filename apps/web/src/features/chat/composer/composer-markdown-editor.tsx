import "katex/dist/katex.min.css";
import "../../../components/editor/markdown-editor.css";
import { defaultKeymap } from "@codemirror/commands";
import { deleteMarkupBackward, insertNewlineContinueMarkup, markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder } from "@codemirror/view";
import { GFM } from "@lezer/markdown";
import {
  Fragment,
  createElement,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { markdownCursorExtension } from "../../../components/editor/cm/cursor.js";
import { markdownFormattingKeymap, markdownIndentUnit } from "../../../components/editor/cm/formatting-keymap.js";
import {
  livePreviewPlugin,
  markdownMathBlockExtension,
  revealCursorLineSourceFacet,
  tableBlockExtension,
  tableSyntaxRefreshPlugin,
} from "../../../components/editor/cm/live-preview.js";
import { livePreviewMarkdownLanguage } from "../../../components/editor/cm/markdown-language.js";
import { mermaidLanguageDescription } from "../../../components/editor/cm/mermaid-language.js";
import { markdownEditorTheme } from "../../../components/editor/markdown-editor-theme.js";
import { scheduleViewportWork } from "../../../shared/ui/use-viewport-activation.js";
import { useResolvedThemeMode } from "../../../shared/theme/use-resolved-theme.js";
import {
  composerReferencesField,
  setComposerReferencesEffect,
  type ComposerReferenceEntry,
} from "./composer-cm-references.js";
import type { ComposerInputHandle, ComposerLayoutMetrics } from "./composer-input-handle.js";
import { referenceDeletionRange, type ComposerReferenceRange } from "./composer-reference-ranges.js";

const externalDocUpdate = Annotation.define<boolean>();

function toReactKeyEvent(event: KeyboardEvent, currentTarget: HTMLElement): ReactKeyboardEvent<HTMLElement> {
  return {
    altKey: event.altKey,
    charCode: event.charCode,
    code: event.code,
    ctrlKey: event.ctrlKey,
    currentTarget,
    get defaultPrevented() {
      return event.defaultPrevented;
    },
    isDefaultPrevented: () => event.defaultPrevented,
    isPropagationStopped: () => false,
    key: event.key,
    keyCode: event.keyCode,
    metaKey: event.metaKey,
    nativeEvent: event,
    preventDefault: () => event.preventDefault(),
    shiftKey: event.shiftKey,
    stopPropagation: () => event.stopPropagation(),
    target: event.target,
  } as unknown as ReactKeyboardEvent<HTMLElement>;
}

function measureViewLayout(view: EditorView): ComposerLayoutMetrics {
  const computed = window.getComputedStyle(view.contentDOM);
  const lineHeight = Number.parseFloat(computed.lineHeight) || 22;
  const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
  const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0;
  const scrollHeight = view.contentDOM.scrollHeight;
  const font = computed.font || `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`.trim();
  return {
    clientWidth: view.scrollDOM.clientWidth,
    displayValue: view.state.doc.toString(),
    font,
    isWrapped: view.state.doc.lines > 1 || scrollHeight > lineHeight + paddingTop + paddingBottom + 4,
    scrollHeight,
  };
}

export function ComposerMarkdownEditor({
  ariaLabel = "输入任务",
  composerRef,
  disabled = false,
  minHeight = 44,
  placeholder = "",
  query,
  readOnly = false,
  references = [],
  renderReferenceIcon,
  value,
  onClick,
  onFocus,
  onKeyDown,
  onLayoutMetricsChange,
  onPaste,
  onReferenceDelete,
  onSelect,
  onValueChange,
}: {
  ariaLabel?: string;
  composerRef: RefObject<ComposerInputHandle | null>;
  disabled?: boolean;
  isMultiline?: boolean;
  minHeight?: number;
  placeholder?: string;
  query: { start: number; end: number } | null;
  readOnly?: boolean;
  references?: readonly ComposerReferenceRange[];
  renderReferenceIcon?: (range: ComposerReferenceRange) => ReactNode;
  value: string;
  onClick?: (selectionStart: number, selectionEnd: number) => void;
  onFocus?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onLayoutMetricsChange?: ((metrics: ComposerLayoutMetrics) => void) | undefined;
  onPaste?: (event: ClipboardEvent) => void;
  onReferenceDelete?: (range: ComposerReferenceRange) => void;
  onSelect?: (selectionStart: number, selectionEnd: number) => void;
  onValueChange?: (value: string, caret: number) => void;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const isDark = useResolvedThemeMode() === "dark";

  const [compartments] = useState(() => ({
    attributes: new Compartment(),
    cursor: new Compartment(),
    editable: new Compartment(),
    placeholder: new Compartment(),
    theme: new Compartment(),
  }));

  // CodeMirror looks up extensions by identity. Keep the field and effect that
  // this editor installed, even if the module is replaced while the tab is open.
  const [referenceExtension] = useState(() => ({
    field: composerReferencesField,
    update: setComposerReferencesEffect,
  }));
  // A blank, unfocused composer need not create CodeMirror and its Markdown
  // extensions in the same commit that swaps conversations. Never defer a draft.
  const [initialized, setInitialized] = useState(() => typeof window.requestIdleCallback !== "function");
  const emptyInput = useRef<HTMLTextAreaElement>(null);
  const focusOnMount = useRef(false);
  const ready = initialized || value !== "" || query !== null || references.length !== 0;
  if (ready && !initialized) setInitialized(true);
  const appliedTheme = useRef(isDark);
  const appliedAttributes = useRef({ ariaLabel, disabled, placeholder, readOnly });
  const disabledRef = useRef(disabled);
  const readOnlyRef = useRef(readOnly);
  const referencesRef = useRef(references);
  const onClickRef = useRef(onClick);
  const onFocusRef = useRef(onFocus);
  const onKeyDownRef = useRef(onKeyDown);
  const onLayoutMetricsChangeRef = useRef(onLayoutMetricsChange);
  const onPasteRef = useRef(onPaste);
  const onReferenceDeleteRef = useRef(onReferenceDelete);
  const onSelectRef = useRef(onSelect);
  const onValueChangeRef = useRef(onValueChange);

  useLayoutEffect(() => {
    disabledRef.current = disabled;
    readOnlyRef.current = readOnly;
    referencesRef.current = references;
    onClickRef.current = onClick;
    onFocusRef.current = onFocus;
    onKeyDownRef.current = onKeyDown;
    onLayoutMetricsChangeRef.current = onLayoutMetricsChange;
    onPasteRef.current = onPaste;
    onReferenceDeleteRef.current = onReferenceDelete;
    onSelectRef.current = onSelect;
    onValueChangeRef.current = onValueChange;
  });

  useLayoutEffect(() => {
    if (ready) return;
    const input = emptyInput.current;
    if (!input) return;
    // Keep keyboard focus, form access and imperative editor commands available
    // immediately. Focusing the input also takes priority over idle activation.
    composerRef.current = Object.assign(input, { focusTarget: input });
    let cancelFrame: (() => void) | undefined;
    const idle = window.requestIdleCallback(() => {
      cancelFrame = scheduleViewportWork(() => setInitialized(true), input);
    });
    return () => {
      window.cancelIdleCallback(idle);
      cancelFrame?.();
      if (composerRef.current?.focusTarget === input) composerRef.current = null;
    };
  }, [composerRef, ready]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!ready || host === null) return;

    const nonEditable = disabled || readOnly;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          revealCursorLineSourceFacet.of(true),
          referenceExtension.field,
          EditorView.lineWrapping,
          markdownIndentUnit,
          compartments.cursor.of(markdownCursorExtension(isDark)),
          compartments.theme.of(markdownEditorTheme(isDark)),
          compartments.editable.of([EditorState.readOnly.of(nonEditable), EditorView.editable.of(!disabled)]),
          compartments.placeholder.of(placeholder.length > 0 ? cmPlaceholder(placeholder) : []),
          compartments.attributes.of(EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            ...(disabled ? { "aria-disabled": "true" } : {}),
            ...(placeholder.length > 0 ? { "data-placeholder": placeholder } : {}),
          })),
          Prec.highest(EditorView.domEventHandlers({
            click: (_event, currentView) => {
              queueMicrotask(() => {
                if (viewRef.current !== currentView) return;
                const sel = currentView.state.selection.main;
                onClickRef.current?.(sel.from, sel.to);
              });
              return false;
            },
            focus: () => {
              onFocusRef.current?.();
              return false;
            },
            keydown: (event, currentView) => {
              if (
                !event.isComposing
                && !disabledRef.current
                && !readOnlyRef.current
                && onReferenceDeleteRef.current !== undefined
                && (event.key === "Backspace" || event.key === "Delete")
              ) {
                const { from, to } = currentView.state.selection.main;
                let matched = referenceDeletionRange(referencesRef.current, from, to, event.key === "Backspace");
                if (matched === null && event.key === "Backspace" && from === to && from > 0) {
                  const charBefore = currentView.state.doc.sliceString(from - 1, from);
                  if (charBefore === " ") {
                    const adjacent = referencesRef.current.find((candidate) => candidate.end === from - 1);
                    if (adjacent !== undefined) matched = { ...adjacent, end: from };
                  }
                }
                if (matched !== null) {
                  event.preventDefault();
                  onReferenceDeleteRef.current(matched);
                  return true;
                }
              }
              if (onKeyDownRef.current !== undefined) {
                onKeyDownRef.current(toReactKeyEvent(event, currentView.contentDOM));
                if (event.defaultPrevented) return true;
              }
              return false;
            },
            paste: (event) => {
              onPasteRef.current?.(event);
              return event.defaultPrevented;
            },
          })),
          keymap.of([
            { key: "Enter", run: insertNewlineContinueMarkup },
            { key: "Shift-Enter", run: insertNewlineContinueMarkup },
            { key: "Backspace", run: deleteMarkupBackward },
            ...markdownFormattingKeymap,
            ...defaultKeymap,
          ]),
          markdown({
            addKeymap: false,
            base: livePreviewMarkdownLanguage,
            codeLanguages: [mermaidLanguageDescription, ...languages],
            extensions: GFM,
          }),
          livePreviewPlugin,
          markdownMathBlockExtension,
          tableBlockExtension,
          tableSyntaxRefreshPlugin,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const isExternal = update.transactions.some((transaction) => transaction.annotation(externalDocUpdate));
              const nextDoc = update.state.doc.toString();
              const sel = update.state.selection.main;
              if (!isExternal) onValueChangeRef.current?.(nextDoc, sel.head);
              onSelectRef.current?.(sel.from, sel.to);
              onLayoutMetricsChangeRef.current?.(measureViewLayout(update.view));
              return;
            }
            if (update.selectionSet) {
              const sel = update.state.selection.main;
              onSelectRef.current?.(sel.from, sel.to);
            }
            if (update.geometryChanged) {
              onLayoutMetricsChangeRef.current?.(measureViewLayout(update.view));
            }
          }),
        ],
      }),
    });

    viewRef.current = view;
    composerRef.current = {
      get value() {
        return view.state.doc.toString();
      },
      get selectionStart() {
        return view.state.selection.main.from;
      },
      get selectionEnd() {
        return view.state.selection.main.to;
      },
      get disabled() {
        return disabledRef.current;
      },
      get readOnly() {
        return readOnlyRef.current;
      },
      get form() {
        return view.dom.closest("form");
      },
      focusTarget: view.contentDOM,
      focus: () => view.focus(),
      setSelectionRange: (start, end) => {
        const docLength = view.state.doc.length;
        const anchor = Math.max(0, Math.min(start, docLength));
        const head = Math.max(0, Math.min(end, docLength));
        view.dispatch({ selection: { anchor, head } });
      },
      closest: (selector) => view.dom.closest(selector),
      contains: (node) => view.dom.contains(node),
    };

    if (focusOnMount.current && !disabled) {
      focusOnMount.current = false;
      view.focus();
    }

    // EditorView has just written its DOM. The initial observer delivery can
    // measure it without forcing synchronous layout of the new conversation.
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      let lastWidth = 0;
      observer = new ResizeObserver(([entry]) => {
        if (viewRef.current !== view || !entry) return;
        const width = entry.contentRect.width;
        if (width > 0 && Math.abs(width - lastWidth) >= 1) {
          lastWidth = width;
          onLayoutMetricsChangeRef.current?.(measureViewLayout(view));
        }
      });
      observer.observe(view.scrollDOM);
    } else {
      onLayoutMetricsChangeRef.current?.(measureViewLayout(view));
    }

    return () => {
      observer?.disconnect();
      if (composerRef.current?.focusTarget === view.contentDOM) composerRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
    // Single long-lived EditorView preserves caret and live-preview state; dynamic props sync via Compartments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useLayoutEffect(() => {
    if (appliedTheme.current === isDark) return;
    appliedTheme.current = isDark;
    viewRef.current?.dispatch({
      effects: [
        compartments.theme.reconfigure(markdownEditorTheme(isDark)),
        compartments.cursor.reconfigure(markdownCursorExtension(isDark)),
      ],
    });
  }, [compartments, isDark]);

  useLayoutEffect(() => {
    const current = appliedAttributes.current;
    if (current.ariaLabel === ariaLabel && current.disabled === disabled
      && current.readOnly === readOnly && current.placeholder === placeholder) return;
    appliedAttributes.current = { ariaLabel, disabled, placeholder, readOnly };
    const nonEditable = disabled || readOnly;
    viewRef.current?.dispatch({
      effects: [
        compartments.editable.reconfigure([EditorState.readOnly.of(nonEditable), EditorView.editable.of(!disabled)]),
        compartments.placeholder.reconfigure(placeholder.length > 0 ? cmPlaceholder(placeholder) : []),
        compartments.attributes.reconfigure(EditorView.contentAttributes.of({
          "aria-label": ariaLabel,
          ...(disabled ? { "aria-disabled": "true" } : {}),
          ...(placeholder.length > 0 ? { "data-placeholder": placeholder } : {}),
        })),
      ],
    });
  }, [ariaLabel, compartments, disabled, placeholder, readOnly]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null || view.composing) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    const sel = view.state.selection.main;
    view.dispatch({
      annotations: externalDocUpdate.of(true),
      changes: { from: 0, insert: value, to: current.length },
      selection: { anchor: Math.min(sel.anchor, value.length), head: Math.min(sel.head, value.length) },
    });
  }, [value]);

  const referenceEntries = useMemo<readonly ComposerReferenceEntry[]>(() => {
    return references.map((range) => {
      const overlapsQuery = query !== null && range.start < query.end && range.end > query.start;
      const iconNode = overlapsQuery ? null : renderReferenceIcon?.(range);
      return {
        iconHtml: iconNode != null ? renderToStaticMarkup(createElement(Fragment, null, iconNode)) : null,
        range,
      };
    });
  }, [query, references, renderReferenceIcon]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const previous = view.state.field(referenceExtension.field).payload;
    if (query === null && referenceEntries.length === 0 && previous.query === null && previous.entries.length === 0) return;
    view.dispatch({
      effects: referenceExtension.update.of({ entries: referenceEntries, query }),
    });
  }, [query, ready, referenceEntries, referenceExtension]);

  return (
    <div ref={hostRef} className="mk-cm-host composer-markdown-editor min-w-0 flex-1" style={{ minHeight }}>
      {ready ? null : (
        <textarea
          ref={emptyInput}
          aria-label={ariaLabel}
          aria-disabled={disabled || undefined}
          className="w-full resize-none border-0 bg-transparent px-[6px] py-[11px] text-[length:var(--app-font-size-body)] leading-[22px] text-[var(--app-foreground)] outline-none placeholder:text-[var(--app-muted-foreground)] disabled:cursor-not-allowed"
          disabled={disabled}
          placeholder={placeholder}
          readOnly={readOnly}
          rows={1}
          style={{ height: minHeight }}
          onFocus={() => {
            focusOnMount.current = true;
            setInitialized(true);
          }}
          onChange={event => {
            onValueChange?.(event.currentTarget.value, event.currentTarget.selectionStart);
            setInitialized(true);
          }}
        />
      )}
    </div>
  );
}
