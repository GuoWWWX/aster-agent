import { forceParsing, syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { RangeSetBuilder, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { isMermaidLanguage } from "../../../../lib/mermaid.js";
import { markdownCaptionText, mermaidFenceCaption } from "@agent/markdown";
import { parseYamlFrontmatter } from "@agent/markdown";
import { findBlockMarkdownMath } from "@agent/markdown";
import { codeFenceLanguageFromInfo } from "../code-block-indent.js";
import { selectedMarkdownTableRows, selectionIntersectsRange, selectionOnLines } from "../selection-utils.js";
import { parseMarkdownTable } from "../markdown-table.js";
import {
  applyTableWidthMode,
  createTableDisplaySettings,
  mapTableDisplaySettings,
  resetTableDisplaySettingsEffect,
  setTableWidthModeEffect,
  tableWidthModeFor,
  type TableDisplaySettings,
  type TableWidthMode,
} from "../table-display-settings.js";
import {
  editMermaidSourceEffect,
  editTableSourceEffect,
  MarkdownFrontmatterWidget,
  MarkdownImageWidget,
  MarkdownMathWidget,
  MermaidWidget,
  selectWholeTableEffect,
  TableWidget,
} from "../widgets.js";
import { renderFrontmatterEffect } from "./callout-state.js";
import { extractFenceBody } from "./collector.js";

function buildMathBlocks(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const editable = !state.readOnly;
  const source = state.doc.toString();

  for (const range of findBlockMarkdownMath(source)) {
    if (editable && selectionOnLines(state, range.from, range.to)) {
      builder.add(range.from, range.to, Decoration.mark({ class: "mk-cm-math-source" }));
      continue;
    }
    const rawFormula = source.slice(range.contentFrom, range.contentTo);
    const formula = rawFormula
      .split(/\r?\n/)
      .map((line) => line.replace(/^[ \t]*(?:>[ \t]?)+/, ""))
      .join("\n")
      .trim();
    if (!formula) continue;
    builder.add(
      range.from,
      range.to,
      Decoration.replace({
        widget: new MarkdownMathWidget(formula, true, range.contentFrom, editable),
        block: true,
      }),
    );
  }

  return builder.finish();
}

/** 独占行的 `$$...$$` / `\[...\]` 使用块级装饰，避免跨行 replace 在 ViewPlugin 中失效。 */
export const markdownMathBlockExtension = StateField.define<{ decorations: DecorationSet; readOnly: boolean }>({
  create: (state) => ({ decorations: buildMathBlocks(state), readOnly: state.readOnly }),
  update: (value, transaction) => {
    const readOnly = transaction.state.readOnly;
    if (!transaction.docChanged && !transaction.selection && readOnly === value.readOnly) return value;
    return { decorations: buildMathBlocks(transaction.state), readOnly };
  },
  provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
});

function buildFrontmatterBlock(state: EditorState, editable: boolean, forceRender = false): DecorationSet {
  const frontmatter = parseYamlFrontmatter(state.doc.toString());
  if (!frontmatter) return Decoration.none;
  if (editable && !forceRender && selectionOnLines(state, frontmatter.from, frontmatter.contentTo)) {
    const closingLine = state.doc.lineAt(frontmatter.contentTo);
    return Decoration.set([
      Decoration.line({ class: "mk-cm-frontmatter-source-end" }).range(closingLine.from),
    ]);
  }

  return Decoration.set([
    Decoration.replace({
      widget: new MarkdownFrontmatterWidget(frontmatter.entries, editable, frontmatter.from),
      block: true,
    }).range(frontmatter.from, frontmatter.to),
  ]);
}

/** 顶部 YAML Frontmatter 在实时预览中渲染为 Obsidian 风格的文档属性。 */
export function frontmatterBlockExtension(editable = true): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => buildFrontmatterBlock(state, editable),
    update: (value, transaction) => {
      if (transaction.effects.some((effect) => effect.is(renderFrontmatterEffect))) {
        return buildFrontmatterBlock(transaction.state, editable, true);
      }
      return transaction.docChanged || transaction.selection
        ? buildFrontmatterBlock(transaction.state, editable)
        : value;
    },
    provide: (self) => EditorView.decorations.from(self),
  });
  const frontmatterDocumentClass = EditorView.editorAttributes.compute(["doc"], (state) => (
    { class: parseYamlFrontmatter(state.doc.toString()) ? "mk-cm-has-frontmatter" : "" }
  ));
  return [field, frontmatterDocumentClass];
}

/**
 * Mermaid 的块级装饰。
 *
 * 必须用 StateField 而不是 ViewPlugin：跨行的 `Decoration.replace` 和
 * `block: true` 的 widget 要在 CM 计算视口之前就存在，ViewPlugin 提供的装饰
 * 那时还没生成——放错层不会报错，只是静默不生效。
 *
 * 代价是这里要遍历整篇文档而不是可见区。可以接受：mermaid 块通常一篇文档里
 * 只有几个，远少于内联标记的数量。
 */
function buildMermaidBlocks(state: EditorState, sourceBlockFrom: number | null, editable: boolean): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();

  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name !== "FencedCode") return undefined;

      const infoNode = ref.node.getChild("CodeInfo");
      const info = infoNode ? state.doc.sliceString(infoNode.from, infoNode.to).trim() : "";
      const language = codeFenceLanguageFromInfo(info);
      if (!isMermaidLanguage(language)) return false;
      let caption = mermaidFenceCaption(info);

      const first = state.doc.lineAt(ref.from);
      const last = state.doc.lineAt(Math.min(ref.to, state.doc.length));
      let replaceFrom = first.from;
      let replaceTo = last.to;
      if (!caption && first.number > 1) {
        const captionLine = state.doc.line(first.number - 1);
        const precedingCaption = markdownCaptionText(captionLine.text);
        if (precedingCaption) {
          caption = precedingCaption;
          replaceFrom = captionLine.from;
        }
      }
      if (!caption && last.number < state.doc.lines) {
        const captionLine = state.doc.line(last.number + 1);
        const followingCaption = markdownCaptionText(captionLine.text);
        if (followingCaption) {
          caption = followingCaption;
          replaceTo = captionLine.to;
        }
      }
      if (sourceBlockFrom !== null && sourceBlockFrom >= replaceFrom && sourceBlockFrom <= replaceTo) return false;
      // Mermaid 是块级 replace，源码平时不在 DOM 里。非空选区经过该块时先撤销
      // replace，才能和普通 Markdown 一样显示完整源码并继续修改。
      if (editable && selectionIntersectsRange(state, replaceFrom, replaceTo)) return false;

      const body = extractFenceBody(state, ref.from, ref.to);
      if (!body.trim()) return false;

      builder.add(
        replaceFrom,
        replaceTo,
        Decoration.replace({ widget: new MermaidWidget(body, first.from, editable, caption), block: true }),
      );
      return false;
    },
  });

  return builder.finish();
}

/// Mermaid 块级装饰：尺寸和布局与深浅色完全无关，
/// 仅需按 editable 初始化与热替换，绝不在主题切换时销毁重建 StateField，
/// 彻底保障 CodeMirror HeightMap 物理高度连续稳定，杜绝视口跳动与滚动位置被重置。
export function mermaidBlockExtension(editable = true): Extension {
  interface MermaidBlockState {
    decorations: DecorationSet;
    parserTree: ReturnType<typeof syntaxTree>;
    sourceBlockFrom: number | null;
  }

  const field = StateField.define<MermaidBlockState>({
    create: (state) => {
      const parserTree = syntaxTree(state);
      return { decorations: buildMermaidBlocks(state, null, editable), parserTree, sourceBlockFrom: null };
    },
    update: (value, tr) => {
      const parserTree = syntaxTree(tr.state);
      const parserChanged = parserTree !== value.parserTree;
      let sourceBlockFrom = value.sourceBlockFrom;
      if (sourceBlockFrom !== null && tr.docChanged) sourceBlockFrom = tr.changes.mapPos(sourceBlockFrom);
      for (const effect of tr.effects) {
        if (editable && effect.is(editMermaidSourceEffect)) sourceBlockFrom = effect.value;
      }
      if (sourceBlockFrom !== null && tr.selection) {
        const headLine = tr.state.doc.lineAt(tr.state.selection.main.head);
        const sourceLine = tr.state.doc.lineAt(Math.min(sourceBlockFrom, tr.state.doc.length));
        let inSourceBlock = false;
        syntaxTree(tr.state).iterate({
          from: sourceLine.from,
          to: sourceLine.to,
          enter: (ref) => {
            if (ref.name !== "FencedCode" || sourceBlockFrom! < ref.from || sourceBlockFrom! >= ref.to) return undefined;
            const last = tr.state.doc.lineAt(Math.min(ref.to, tr.state.doc.length));
            inSourceBlock = headLine.number >= sourceLine.number && headLine.number <= last.number;
            return false;
          },
        });
        if (!inSourceBlock) sourceBlockFrom = null;
      }
      // Mermaid 是否需要替换为图形取决于非空选区；选区变化也必须重建块级装饰。
      // 大段粘贴后语法树可能在后台才补齐；解析树变化时也必须重建，否则要等
      // 用户再点击一次产生选区事务后才会把源码替换成图表。
      if (!tr.docChanged && tr.selection === undefined && !parserChanged && sourceBlockFrom === value.sourceBlockFrom) return value;
      return { decorations: buildMermaidBlocks(tr.state, sourceBlockFrom, editable), parserTree, sourceBlockFrom };
    },
    provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
  });
  return field;
}

function imageSelectionIsEditing(state: EditorState, from: number, to: number): boolean {
  const selection = state.selection.main;
  if (selection.empty) return selection.head >= from && selection.head < to;
  const selectsWholeImage = selection.from <= from && selection.to >= to;
  return !selectsWholeImage && selection.from < to && selection.to > from;
}

function imageIsSelected(state: EditorState, from: number, to: number): boolean {
  const selection = state.selection.main;
  return !selection.empty && selection.from <= from && selection.to >= to;
}

function markdownImageAlt(source: string) {
  const matched = source.match(/^!\[([\s\S]*)\]\([\s\S]*\)$/);
  return matched?.[1] ?? "";
}

function buildImageBlocks(state: EditorState, markdownSourcePath: string | undefined, editable: boolean): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();

  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name !== "Image") return undefined;

      const line = state.doc.lineAt(ref.from);
      const source = state.doc.sliceString(ref.from, ref.to);
      if (state.doc.sliceString(line.from, line.to).trim() !== source.trim() || (editable && imageSelectionIsEditing(state, ref.from, ref.to))) return false;

      const url = ref.node.getChild("URL");
      const src = url ? state.doc.sliceString(url.from, url.to) : "";
      if (!src) return false;

      builder.add(
        line.from,
        line.to,
        Decoration.replace({
          widget: new MarkdownImageWidget(
            src,
            markdownImageAlt(source),
            markdownSourcePath,
            line.from,
            line.to,
            editable && imageIsSelected(state, line.from, line.to),
            editable,
          ),
          block: true,
        }),
      );
      return false;
    },
  });

  return builder.finish();
}

/** 图片和 Mermaid 一样以块级 decoration 替换，确保在编辑区中独占一行并居中。 */
export function markdownImageBlockExtension(markdownSourcePath?: string, editable = true): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => buildImageBlocks(state, markdownSourcePath, editable),
    update: (value, tr) => tr.docChanged || tr.selection ? buildImageBlocks(tr.state, markdownSourcePath, editable) : value,
    provide: (self) => EditorView.decorations.from(self),
  });
  return field;
}

function buildTableBlocks(
  state: EditorState,
  sourceTableFrom: number | null,
  displaySettings: TableDisplaySettings,
  documentSelectedTableRows: ReadonlyMap<number, readonly number[]>,
  selectedFromToolbarTableFrom: number | null,
  editable: boolean,
  tree = syntaxTree(state),
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();

  tree.iterate({
    enter: (ref) => {
      if (ref.name !== "Table") return undefined;

      const { first, last } = markdownTableBlockLines(state, ref.from, ref.to);

      // 只有 Widget 内的专用按钮能进入源码态；普通 selection 变化不再拆掉整张表。
      if (sourceTableFrom !== null && sourceTableFrom >= first.from && sourceTableFrom <= last.to) return false;

      const source = state.doc.sliceString(first.from, last.to);
      const table = parseMarkdownTable(source);
      if (!table) return false;

      builder.add(
        first.from,
        last.to,
        Decoration.replace({
          widget: new TableWidget(
            table,
            source,
            first.from,
            last.to,
            tableWidthModeFor(displaySettings, first.from),
            documentSelectedTableRows.get(first.from) ?? [],
            editable && selectedFromToolbarTableFrom === first.from,
            editable,
          ),
          block: true,
        }),
      );
      return false;
    },
  });

  return builder.finish();
}

function documentSelectedTableRows(state: EditorState): ReadonlyMap<number, readonly number[]> {
  const selected = new Map<number, readonly number[]>();
  if (state.selection.ranges.every((range) => range.empty)) return selected;

  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name !== "Table") return undefined;
      const { first, last } = markdownTableBlockLines(state, ref.from, ref.to);
      const rows = selectedMarkdownTableRows(state, first.from, last.to);
      if (rows.length > 0) selected.set(first.from, rows);
      return false;
    },
  });

  return selected;
}

function sameDocumentTableRows(
  left: ReadonlyMap<number, readonly number[]>,
  right: ReadonlyMap<number, readonly number[]>,
): boolean {
  return left.size === right.size && [...left].every(([position, rows]) => {
    const otherRows = right.get(position);
    return otherRows !== undefined
      && rows.length === otherRows.length
      && rows.every((row, index) => row === otherRows[index]);
  });
}

interface TableBlockState {
  decorations: DecorationSet;
  parserTree: ReturnType<typeof syntaxTree>;
  sourceTableFrom: number | null;
  displaySettings: TableDisplaySettings;
  documentSelectedTableRows: ReadonlyMap<number, readonly number[]>;
  selectedFromToolbarTableFrom: number | null;
  readOnly: boolean;
}

function selectionInsideSourceTable(state: EditorState, sourceTableFrom: number): boolean {
  let inside = false;
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name !== "Table") return undefined;
      const { first, last } = markdownTableBlockLines(state, ref.from, ref.to);
      if (sourceTableFrom < first.from || sourceTableFrom > last.to) return false;
      const selection = state.selection.main;
      // 表格源码整体被选中时必须继续保留源码态；但折叠光标恰好落在
      // 表格末尾已经属于下一处插入点，不能让粘贴后的表格永久停在源码态。
      inside = selection.empty
        ? selection.head >= first.from && selection.head <= last.to
        : selection.from <= last.to && selection.to > first.from;
      return false;
    },
  });
  return inside;
}

/** GFM 表格的块级装饰，和 Mermaid 一样用 StateField 而不是 ViewPlugin。 */
export const tableBlockExtension = StateField.define<TableBlockState>({
  create: (state) => {
    const displaySettings = createTableDisplaySettings();
    const readOnly = state.readOnly;
    const selectedTableRows = documentSelectedTableRows(state);
    const parserTree = syntaxTree(state);
    return {
      decorations: buildTableBlocks(state, null, displaySettings, selectedTableRows, null, !readOnly, parserTree),
      parserTree,
      sourceTableFrom: null,
      displaySettings,
      documentSelectedTableRows: selectedTableRows,
      selectedFromToolbarTableFrom: null,
      readOnly,
    };
  },
  update: (value, tr) => {
    const parserTree = syntaxTree(tr.state);
    const parserChanged = parserTree !== value.parserTree;
    const readOnly = tr.state.readOnly;
    let sourceTableFrom = value.sourceTableFrom;
    let displaySettings = tr.docChanged
      ? mapTableDisplaySettings(value.displaySettings, (position) => tr.changes.mapPos(position))
      : value.displaySettings;
    let selectedFromToolbarTableFrom = value.selectedFromToolbarTableFrom;
    if (sourceTableFrom !== null && tr.docChanged) sourceTableFrom = tr.changes.mapPos(sourceTableFrom);
    let selectedFromToolbar = false;
    for (const effect of tr.effects) {
      if (!readOnly && effect.is(editTableSourceEffect)) sourceTableFrom = effect.value;
      if (!readOnly && effect.is(selectWholeTableEffect)) {
        selectedFromToolbarTableFrom = effect.value;
        selectedFromToolbar = true;
      }
      if (effect.is(resetTableDisplaySettingsEffect)) displaySettings = createTableDisplaySettings(effect.value);
      if (effect.is(setTableWidthModeEffect)) displaySettings = applyTableWidthMode(displaySettings, effect.value);
    }
    if (readOnly) {
      sourceTableFrom = null;
      selectedFromToolbarTableFrom = null;
    }
    if (tr.docChanged && !selectedFromToolbar) selectedFromToolbarTableFrom = null;
    if (!readOnly && tr.effects.some((effect) => effect.is(editTableSourceEffect))) selectedFromToolbarTableFrom = null;
    const selectedTableRows = tr.docChanged || tr.selection || parserChanged || readOnly !== value.readOnly
      ? documentSelectedTableRows(tr.state)
      : value.documentSelectedTableRows;
    const selectionChanged = !sameDocumentTableRows(value.documentSelectedTableRows, selectedTableRows);
    if (sourceTableFrom !== null && tr.selection && !selectionInsideSourceTable(tr.state, sourceTableFrom)) {
      sourceTableFrom = null;
    }

    if (!tr.docChanged
      && sourceTableFrom === value.sourceTableFrom
      && displaySettings === value.displaySettings
      && !parserChanged
      && !selectionChanged
      && selectedFromToolbarTableFrom === value.selectedFromToolbarTableFrom
      && readOnly === value.readOnly) return value;
    return {
      decorations: buildTableBlocks(tr.state, sourceTableFrom, displaySettings, selectedTableRows, selectedFromToolbarTableFrom, !readOnly, parserTree),
      parserTree,
      sourceTableFrom,
      displaySettings,
      documentSelectedTableRows: selectedTableRows,
      selectedFromToolbarTableFrom,
      readOnly,
    };
  },
  provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
});

/**
 * CodeMirror 会在空闲时间逐步扩展语法树。表格是 StateField，不能像内联预览那样
 * 靠 viewport 更新自动重建，所以主动推进到当前可视末尾并派发空事务通知字段刷新。
 */
class TableSyntaxRefreshPlugin {
  private frame: number | null = null;

  constructor(view: EditorView) {
    this.schedule(view);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged) this.schedule(update.view);
  }

  destroy(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
  }

  private schedule(view: EditorView): void {
    if (this.frame !== null || syntaxTreeAvailable(view.state, view.viewport.to)) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (syntaxTreeAvailable(view.state, view.viewport.to)) return;
      forceParsing(view, view.viewport.to, 12);
      this.schedule(view);
    });
  }
}

function markdownTableBlockLines(state: EditorState, from: number, to: number) {
  const first = state.doc.lineAt(from);
  const lastPos = Math.max(from, Math.min(to - 1, state.doc.length - 1));
  let last = state.doc.lineAt(lastPos);
  if (last.number > first.number && markdownCaptionText(last.text)) {
    last = state.doc.line(last.number - 1);
  }
  return { first, last };
}

export const tableSyntaxRefreshPlugin = ViewPlugin.fromClass(TableSyntaxRefreshPlugin);

export type TableDisplayContext = {
  tableFrom: number | null;
  widthMode: TableWidthMode;
  scope: "global" | "table";
};

export function getTableDisplayContext(state: EditorState, tableFrom: number | null): TableDisplayContext {
  // HMR may briefly retain a state created with the previous field identity.
  // Treat that transition as the default table context instead of crashing the editor.
  const displaySettings = state.field(tableBlockExtension, false)?.displaySettings ?? createTableDisplaySettings();
  const hasTableOverride = tableFrom !== null && displaySettings.widthModeOverrides.has(tableFrom);
  return {
    tableFrom,
    widthMode: tableFrom === null
      ? displaySettings.defaultWidthMode
      : tableWidthModeFor(displaySettings, tableFrom),
    scope: hasTableOverride ? "table" : "global",
  };
}
