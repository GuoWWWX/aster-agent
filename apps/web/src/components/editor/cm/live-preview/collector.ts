import { syntaxTree } from "@codemirror/language";
import { Facet, type EditorState, type Range } from "@codemirror/state";
import { Decoration, type WidgetType } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { cursorOnLines, selectionIntersectsRange, selectionTouchesOnSameLine } from "../selection-utils.js";

/** When enabled (e.g. chat composer), placing the cursor on a line reveals all Markdown syntax on that line. */
export const revealCursorLineSourceFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/** Protected document ranges (e.g. composer mentions/quote tags) that live-preview replace/hide widgets must not overlap. */
export const livePreviewProtectedRangesFacet = Facet.define<
  readonly { from: number; to: number }[],
  readonly { from: number; to: number }[]
>({
  combine: (values) => values.flat(),
});

// 复用同一个 Decoration 实例，避免每次重建都 new 出成千上万个等价对象。
const hiddenMark = Decoration.replace({});
const lineDecorationCache = new Map<string, Decoration>();
const markDecorationCache = new Map<string, Decoration>();

export function lineDecoration(className: string): Decoration {
  let deco = lineDecorationCache.get(className);
  if (!deco) {
    deco = Decoration.line({ class: className });
    lineDecorationCache.set(className, deco);
  }
  return deco;
}

export function markDecoration(className: string, attributes?: Record<string, string>): Decoration {
  if (attributes) return Decoration.mark({ ...(className ? { class: className } : {}), attributes });
  let deco = markDecorationCache.get(className);
  if (!deco) {
    deco = Decoration.mark({ class: className });
    markDecorationCache.set(className, deco);
  }
  return deco;
}

/** 装饰收集器：内联装饰和「原子区间」要分两套，原因见 atomicRanges 的注释。 */
export type DecorationCollector = {
  readonly state: EditorState;
  /**
   * 编辑器没有焦点时一律按「不命中」处理，即使 state 里还留着上次的选区。
   * 否则失焦后文档里会永远杵着一行裸源码，看着像渲染坏了。
   */
  readonly focused: boolean;
  readonly revealFullLine: boolean;
  readonly protectedRanges: readonly { from: number; to: number }[];
  readonly decorations: Range<Decoration>[];
  readonly atomics: Range<Decoration>[];
  readonly mathRanges: Array<{ from: number; to: number }>;
};

function intersectsProtectedRange(collector: DecorationCollector, from: number, to: number): boolean {
  if (collector.protectedRanges.length === 0) return false;
  const end = Math.max(from + 1, to);
  return collector.protectedRanges.some((range) => from < range.to && end > range.from);
}

// 列表标记和复选框专用：pad 不跨行，避免光标停在上一行末尾误触发下一行源码展开。
export function touchesSameLine(collector: DecorationCollector, from: number, to: number): boolean {
  if (collector.revealFullLine) return cursorLine(collector, from, to);
  return collector.focused && selectionTouchesOnSameLine(collector.state, from, to);
}

// 链接允许光标停在源码起止边界时展开，但不向外扩字符。
// CodeMirror 会把可见链接文字末端的光标吸附到整个 Link 节点的末端；若用严格不等式，
// 用户看到光标紧贴链接，源码却仍被隐藏。限制在同一行可避免影响下一行。
export function cursorInside(collector: DecorationCollector, from: number, to: number): boolean {
  if (collector.revealFullLine) return cursorLine(collector, from, to);
  return collector.focused && selectionTouchesOnSameLine(collector.state, from, to, 0);
}

/** 非空选区覆盖到的 Markdown 对象统一显示源码，表格和图片由各自的块级字段处理。 */
export function sourceSelected(collector: DecorationCollector, from: number, to: number): boolean {
  return collector.focused && selectionIntersectsRange(collector.state, from, to);
}

// 双链被拖选或光标落到源码范围及其边界时还原源码。
export function wikilinkSourceActive(collector: DecorationCollector, from: number, to: number): boolean {
  return sourceSelected(collector, from, to) || cursorInside(collector, from, to);
}

// 选区跨行时只在光标（head）所在行展开源码，其他行保持渲染态。
export function cursorLine(collector: DecorationCollector, from: number, to: number): boolean {
  return collector.focused && cursorOnLines(collector.state, from, to);
}

/**
 * 隐藏一段源码标记。
 *
 * 两道守卫都不能省：
 * - from >= to：语法树滞后于文档时会算出空区间，空的 replace 会被 CM 当成 point decoration，
 *   在 atomicRanges 里表现为一个永远跳不出去的零宽陷阱。
 * - 跨行：ViewPlugin 提供的 replace 一旦包住换行符，CM 会直接抛
 *   "Decorations that replace line breaks may not be specified via plugins"。
 */
export function hide(collector: DecorationCollector, from: number, to: number): void {
  if (from >= to) return;
  const doc = collector.state.doc;
  if (to > doc.length) return;
  if (doc.lineAt(from).number !== doc.lineAt(to).number) return;
  if (intersectsProtectedRange(collector, from, to)) return;

  collector.decorations.push(hiddenMark.range(from, to));
  collector.atomics.push(hiddenMark.range(from, to));
}

export function addMark(collector: DecorationCollector, from: number, to: number, className: string, attributes?: Record<string, string>): void {
  if (from >= to || to > collector.state.doc.length) return;
  if (intersectsProtectedRange(collector, from, to)) return;
  collector.decorations.push(markDecoration(className, attributes).range(from, to));
}

export function addWidget(collector: DecorationCollector, position: number, widget: WidgetType, side = -1): void {
  if (position < 0 || position > collector.state.doc.length) return;
  if (collector.protectedRanges.some((range) => position >= range.from && position < range.to)) return;
  collector.decorations.push(Decoration.widget({ widget, side }).range(position));
}

export function replaceInline(collector: DecorationCollector, from: number, to: number, widget: WidgetType): void {
  if (from >= to || to > collector.state.doc.length) return;
  if (collector.state.doc.lineAt(from).number !== collector.state.doc.lineAt(to).number) return;
  if (intersectsProtectedRange(collector, from, to)) return;
  const replacement = Decoration.replace({ widget });
  collector.decorations.push(replacement.range(from, to));
  collector.atomics.push(replacement.range(from, to));
}

export function addLine(collector: DecorationCollector, linePos: number, className: string): void {
  collector.decorations.push(lineDecoration(className).range(linePos));
}

/** 数出 mark 之后紧跟着的空格数——`### 标题` 要连同分隔空格一起藏掉，否则渲染态行首会多出一个空洞。 */
export function trailingSpaceCount(state: EditorState, from: number, limit = 4): number {
  const text = state.doc.sliceString(from, Math.min(from + limit, state.doc.length));
  let count = 0;
  while (count < text.length && (text[count] === " " || text[count] === "\t")) count += 1;
  return count;
}

export function listMarkerRangeTo(state: EditorState, markerTo: number): number {
  const line = state.doc.lineAt(markerTo);
  return markerTo + trailingSpaceCount(state, markerTo, line.to - markerTo);
}

/** 遍历子节点：找特定类型的直接子节点，避免用 iterate 时丢失「父节点是谁」这个上下文。 */
export function childrenOfType(node: SyntaxNode, typeName: string): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === typeName) result.push(child);
  }
  return result;
}

/** 无序列表的嵌套层级，用来决定圆点符号。ListMark → ListItem → BulletList，所以要跳着往上数。 */
export function bulletDepth(node: SyntaxNode): number {
  let depth = 0;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "BulletList" || parent.name === "OrderedList") depth += 1;
  }
  return Math.max(0, depth - 1);
}

/** 任务列表的 `- [ ]` 是一个完整标记；显隐判断不能把列表符号和复选框拆开。 */
export function taskSourceRange(node: SyntaxNode): { from: number; to: number } | undefined {
  let listItem: SyntaxNode | null = node;
  while (listItem && listItem.name !== "ListItem") listItem = listItem.parent;
  if (!listItem) return undefined;

  const listMark = listItem.getChild("ListMark");
  const task = listItem.getChild("Task");
  const taskMarker = node.name === "TaskMarker" ? node : task?.getChild("TaskMarker");
  if (!listMark || !taskMarker) return undefined;
  return { from: listMark.from, to: taskMarker.to };
}

export function hasSyntaxAncestor(node: SyntaxNode, names: ReadonlySet<string>): boolean {
  for (let current: SyntaxNode | null = node; current; current = current.parent) {
    if (names.has(current.name)) return true;
  }
  return false;
}

export function isInsideOrCrossingMath(from: number, to: number, mathRanges: Array<{ from: number; to: number }>): boolean {
  for (const math of mathRanges) {
    if (from < math.to && to > math.from) {
      if (!(from <= math.from && to >= math.to)) return true;
    }
  }
  return false;
}

export function insideProtectedInlineSource(state: EditorState, position: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent) {
    if (node.name === "Link" || node.name === "Autolink" || node.name === "InlineCode" || node.name === "FencedCode" || node.name === "CodeBlock") return true;
  }
  return false;
}

export function insideFencedCode(state: EditorState, position: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent) {
    if (node.name === "FencedCode") return true;
  }
  return false;
}

/** 取围栏之间的正文，去掉首尾的 ``` 行。 */
export function extractFenceBody(state: EditorState, from: number, to: number): string {
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(Math.min(to, state.doc.length));
  if (last.number <= first.number) return "";

  const bodyStartLine = first.number + 1;
  const closing = /^[ \t]*(?:>[ \t]?)*[ \t]*(```|~~~)/.test(last.text);
  const bodyEndLine = closing
    ? (last.number - 1 >= bodyStartLine ? last.number - 1 : bodyStartLine)
    : last.number;

  const lines: string[] = [];
  for (let ln = bodyStartLine; ln <= bodyEndLine; ln += 1) {
    const text = state.doc.line(ln).text;
    lines.push(text.replace(/^[ \t]*(?:>[ \t]?)+/, ""));
  }
  return lines.join("\n");
}

/** 取围栏代码块的纯文本正文（供复制按钮使用），去掉首尾围栏行。 */
export function extractFenceCodeText(state: EditorState, from: number, to: number): string {
  return extractFenceBody(state, from, to);
}
