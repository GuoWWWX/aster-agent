import { StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { livePreviewProtectedRangesFacet } from "../../../components/editor/cm/live-preview.js";
import type { ComposerReferenceRange } from "./composer-reference-ranges.js";

export type ComposerReferenceEntry = {
  range: ComposerReferenceRange;
  iconHtml: string | null;
};

export type ComposerReferencesPayload = {
  query: { start: number; end: number } | null;
  entries: readonly ComposerReferenceEntry[];
};

export const setComposerReferencesEffect = StateEffect.define<ComposerReferencesPayload>();

class ComposerQuoteTagWidget extends WidgetType {
  constructor(
    private readonly sourceKind: string,
    private readonly labelText: string,
    private readonly preview: string | undefined,
    private readonly iconHtml: string | null,
  ) {
    super();
  }

  override eq(other: ComposerQuoteTagWidget): boolean {
    return (
      other.sourceKind === this.sourceKind
      && other.labelText === this.labelText
      && other.preview === this.preview
      && other.iconHtml === this.iconHtml
    );
  }

  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "composer-inline-quote-tag inline-flex items-center px-1.5 py-0.5 align-baseline";
    span.dataset.composerQuoteTag = "true";
    if (this.preview) span.title = this.preview;
    span.dataset.sourceKind = this.sourceKind;
    if (this.iconHtml !== null) {
      const icon = document.createElement("span");
      icon.className = "mr-1 inline-flex shrink-0 items-center justify-center";
      icon.dataset.composerReferenceIcon = "";
      icon.innerHTML = this.iconHtml;
      span.append(icon);
    }
    const label = document.createElement("span");
    label.textContent = this.labelText;
    span.append(label);
    return span;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

class ComposerRefIconWidget extends WidgetType {
  constructor(private readonly iconHtml: string) {
    super();
  }

  override eq(other: ComposerRefIconWidget): boolean {
    return other.iconHtml === this.iconHtml;
  }

  override toDOM(): HTMLElement {
    const icon = document.createElement("span");
    icon.className = "mr-0.5 inline-flex shrink-0 items-center justify-center align-middle";
    icon.dataset.composerReferenceIcon = "";
    icon.innerHTML = this.iconHtml;
    return icon;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function buildComposerReferences(doc: Text, payload: ComposerReferencesPayload): {
  decorations: DecorationSet;
  atomics: DecorationSet;
  protectedRanges: readonly { from: number; to: number }[];
} {
  const length = doc.length;
  const query = payload.query !== null && payload.query.end <= length && payload.query.start < payload.query.end
    ? payload.query
    : null;
  const sortedEntries = [...payload.entries]
    .filter((entry) => entry.range.start >= 0 && entry.range.end <= length && entry.range.start < entry.range.end)
    .sort((left, right) => left.range.start - right.range.start);

  const decorations = [];
  const atomics = [];
  const protectedRanges: { from: number; to: number }[] = [];
  let cursor = 0;

  for (const entry of sortedEntries) {
    const { range, iconHtml } = entry;
    if (range.start < cursor) continue;
    cursor = range.end;
    protectedRanges.push({ from: range.start, to: range.end });

    const overlapsQuery = query !== null && range.start < query.end && range.end > query.start;
    if (range.kind === "quote") {
      const labelText = doc.sliceString(range.start + 1, range.end);
      const quoteDecoration = Decoration.replace({
        widget: new ComposerQuoteTagWidget(range.sourceKind ?? "selection", labelText, range.quotePreview, iconHtml),
      }).range(range.start, range.end);
      decorations.push(quoteDecoration);
      atomics.push(quoteDecoration);
      continue;
    }

    if (iconHtml !== null && !overlapsQuery && range.end > range.start + 1) {
      const iconDecoration = Decoration.replace({
        widget: new ComposerRefIconWidget(iconHtml),
      }).range(range.start, range.start + 1);
      decorations.push(iconDecoration);
      atomics.push(iconDecoration);
      decorations.push(
        Decoration.mark({
          attributes: { "data-composer-query": "true" },
          class: "text-[var(--app-accent)]",
        }).range(range.start + 1, range.end),
      );
      continue;
    }

    decorations.push(
      Decoration.mark({
        attributes: { "data-composer-query": "true" },
        class: "text-[var(--app-accent)]",
      }).range(range.start, range.end),
    );
  }

  if (query !== null && !protectedRanges.some((range) => query.start < range.to && query.end > range.from)) {
    protectedRanges.push({ from: query.start, to: query.end });
    decorations.push(
      Decoration.mark({
        attributes: { "data-composer-query": "true" },
        class: "text-[var(--app-accent)]",
      }).range(query.start, query.end),
    );
  }

  protectedRanges.sort((left, right) => left.from - right.from);
  return {
    atomics: Decoration.set(atomics, true),
    decorations: Decoration.set(decorations, true),
    protectedRanges,
  };
}

type ComposerReferencesState = {
  payload: ComposerReferencesPayload;
  decorations: DecorationSet;
  atomics: DecorationSet;
  protectedRanges: readonly { from: number; to: number }[];
};

const EMPTY_PAYLOAD: ComposerReferencesPayload = { query: null, entries: [] };

export const composerReferencesField = StateField.define<ComposerReferencesState>({
  create: () => ({
    atomics: Decoration.none,
    decorations: Decoration.none,
    payload: EMPTY_PAYLOAD,
    protectedRanges: [],
  }),
  update: (value, transaction) => {
    const effect = transaction.effects.find((candidate) => candidate.is(setComposerReferencesEffect));
    if (effect !== undefined) {
      return {
        payload: effect.value,
        ...buildComposerReferences(transaction.state.doc, effect.value),
      };
    }
    if (!transaction.docChanged) return value;
    const mappedProtectedRanges = value.protectedRanges
      .map((range) => ({
        from: transaction.changes.mapPos(range.from, 1),
        to: transaction.changes.mapPos(range.to, -1),
      }))
      .filter((range) => range.to > range.from);
    return {
      atomics: value.atomics.map(transaction.changes),
      decorations: value.decorations.map(transaction.changes),
      payload: value.payload,
      protectedRanges: mappedProtectedRanges,
    };
  },
  provide: (self) => [
    EditorView.decorations.from(self, (state) => state.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(self).atomics),
    livePreviewProtectedRangesFacet.from(self, (state) => state.protectedRanges),
  ],
});
