import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import type { SyntaxNodeRef } from "@lezer/common";
import { findBareExternalLinks, findObsidianWikilinks, isExternalDocumentLink, isMarkdownWikilinkTarget } from "@agent/markdown";
import { findInlineMarkdownMath } from "@agent/markdown";
import { findRelaxedStrongRanges } from "@agent/markdown";
import { findRelaxedEmphasisRanges } from "@agent/markdown";
import { markdownInlineHtmlTagRanges } from "@agent/markdown";
import { markdownLinkTarget } from "../markdown-link-target.js";
import {
  markdownSourceIndentClass,
  markdownSourceIndentLength,
  parseMarkdownSourceListLine,
  sourceOrderedListValue,
  splitMarkdownQuotePrefix,
} from "../source-indent.js";
import { BulletWidget, MarkdownBreakWidget, MarkdownLinkIconWidget, MarkdownMathWidget, MarkdownWikilinkWidget, OrderedListWidget } from "../widgets.js";
import {
  addLine,
  addMark,
  addWidget,
  childrenOfType,
  cursorInside,
  cursorLine,
  hasSyntaxAncestor,
  hide,
  insideFencedCode,
  insideProtectedInlineSource,
  isInsideOrCrossingMath,
  listMarkerRangeTo,
  replaceInline,
  sourceSelected,
  touchesSameLine,
  trailingSpaceCount,
  wikilinkSourceActive,
  type DecorationCollector,
} from "./collector.js";

export const headingPattern = /^ATXHeading([1-6])$/;

export function handleHeading(collector: DecorationCollector, ref: SyntaxNodeRef, level: number): void {
  const state = collector.state;
  addLine(collector, state.doc.lineAt(ref.from).from, `mk-cm-heading mk-cm-h${level}`);

  // 标题在空光标或非空选区命中时都还原 Markdown 标记。
  if (cursorLine(collector, ref.from, ref.to) || sourceSelected(collector, ref.from, ref.to)) return;

  const node = ref.node;
  for (const mark of childrenOfType(node, "HeaderMark")) {
    if (mark.from === ref.from) {
      // 开头的 `###`，连同后面的分隔空格一起藏。
      hide(collector, mark.from, mark.to + trailingSpaceCount(state, mark.to));
    } else {
      // 闭合形式 `### 标题 ###`：把前面的空格一并吃掉，否则行尾会留下悬空空格。
      let start = mark.from;
      while (start > ref.from && /[ \t]/.test(state.doc.sliceString(start - 1, start))) start -= 1;
      hide(collector, start, mark.to);
    }
  }

  // Pandoc 的 `{-}` 与旧版 `{.unnumbered}` 只控制 Word 编号，阅读态不显示。
  const source = state.doc.sliceString(ref.from, ref.to);
  const attribute = source.match(/\s*\{([^{}]*)\}\s*$/);
  const unnumbered = attribute?.[1]?.split(/\s+/)
    .some((value) => value === "-" || value === ".unnumbered" || value === "unnumbered");
  if (unnumbered && attribute?.index !== undefined) hide(collector, ref.from + attribute.index, ref.to);
}

/** 加粗 / 斜体 / 删除线 / 行内代码共用一套：整体加 mark 类，两端的标记按内联粒度显隐。 */
export function handleInlineWrapper(
  collector: DecorationCollector,
  ref: SyntaxNodeRef,
  markType: string,
  className: string,
): void {
  addMark(collector, ref.from, ref.to, className);
  if (cursorInside(collector, ref.from, ref.to) || sourceSelected(collector, ref.from, ref.to)) return;
  for (const mark of childrenOfType(ref.node, markType)) {
    hide(collector, mark.from, mark.to);
  }
}

function isInsideObsidianWikilink(state: EditorState, from: number, to: number): boolean {
  const line = state.doc.lineAt(from);
  if (to > line.to) return false;
  return findObsidianWikilinks(line.text).some((wikilink) => {
    const wikilinkFrom = line.from + wikilink.from;
    const wikilinkTo = line.from + wikilink.to;
    return from >= wikilinkFrom && to <= wikilinkTo;
  });
}

const relaxedStrongExcludedNodes = new Set([
  "StrongEmphasis",
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "Link",
  "Autolink",
]);

const relaxedEmphasisExcludedNodes = new Set([
  "StrongEmphasis",
  "Emphasis",
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "Link",
  "Autolink",
]);

export function addRelaxedStrong(collector: DecorationCollector, lineFrom: number, tree: ReturnType<typeof syntaxTree>): void {
  const line = collector.state.doc.lineAt(lineFrom);
  for (const range of findRelaxedStrongRanges(line.text)) {
    const from = line.from + range.from;
    const to = line.from + range.to;
    if (isInsideOrCrossingMath(from, to, collector.mathRanges)) continue;
    const contentFrom = line.from + range.contentFrom;
    const contentNode = tree.resolveInner(contentFrom, 1);
    if (hasSyntaxAncestor(contentNode, relaxedStrongExcludedNodes)) continue;
    if (isInsideObsidianWikilink(collector.state, from, to)) continue;

    addMark(collector, from, to, "mk-cm-strong");
    if (cursorInside(collector, from, to) || sourceSelected(collector, from, to)) continue;
    hide(collector, from, contentFrom);
    hide(collector, line.from + range.contentTo, to);
  }
}

export function addRelaxedEmphasis(collector: DecorationCollector, lineFrom: number, tree: ReturnType<typeof syntaxTree>): void {
  const line = collector.state.doc.lineAt(lineFrom);
  for (const range of findRelaxedEmphasisRanges(line.text)) {
    const from = line.from + range.from;
    const to = line.from + range.to;
    if (isInsideOrCrossingMath(from, to, collector.mathRanges)) continue;
    const contentFrom = line.from + range.contentFrom;
    const contentNode = tree.resolveInner(contentFrom, 1);
    if (hasSyntaxAncestor(contentNode, relaxedEmphasisExcludedNodes)) continue;
    if (isInsideObsidianWikilink(collector.state, from, to)) continue;

    addMark(collector, from, to, "mk-cm-em");
    if (cursorInside(collector, from, to) || sourceSelected(collector, from, to)) continue;
    hide(collector, from, contentFrom);
    hide(collector, line.from + range.contentTo, to);
  }
}

/**
 * 行内链接：`[文本](地址)` 渲染成只剩「文本」。
 *
 * Lezer 给出的子节点顺序固定为 LinkMark(`[`) … LinkMark(`]`) LinkMark(`(`) URL LinkMark(`)`)，
 * 所以拿前两个 LinkMark 就够：第一个单独藏，第二个直接藏到 Link 节点结尾，
 * 一次覆盖 `](地址)`、`](地址 "标题")` 和引用式 `][ref]` 三种写法。
 */
export function handleLink(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  // Lezer 会把 `[[目标|显示名]]` 内层的方括号当成普通链接。双链已由行级
  // 渲染接管，不能再叠加一层普通链接标记，否则点击会拿到错误的目标字符串。
  if (isInsideObsidianWikilink(collector.state, ref.from, ref.to)) return;
  const target = markdownLinkTarget(collector.state, ref.node);
  // Lezer 会把 callout 的 `[!abstract]` 与未定义快捷方括号 `[文字]` 识别为无目标链接。
  if (!target) return;
  const kind = isExternalDocumentLink(target) ? "external" : "document";
  // 光标已经进入源码时，链接必须退回为可编辑文本；保留 data 属性会让点击
  // `[`、`]` 或链接文字继续触发跳转，无法修改 Markdown。
  const editingSource = cursorInside(collector, ref.from, ref.to) || sourceSelected(collector, ref.from, ref.to);
  const linkTarget = target && !editingSource ? { "data-mk-link-target": target } : undefined;
  const marks = childrenOfType(ref.node, "LinkMark");
  if (marks.length < 2) {
    addMark(collector, ref.from, ref.to, `mk-cm-link mk-cm-link--${kind}`, linkTarget);
    return;
  }

  const open = marks[0];
  const close = marks[1];
  if (open === undefined || close === undefined) return;
  addMark(collector, open.to, close.from, `mk-cm-link mk-cm-link--${kind}`, linkTarget);

  if (editingSource) return;
  if (target) addWidget(collector, open.to, new MarkdownLinkIconWidget(kind, target), -1);
  hide(collector, open.from, open.to);
  hide(collector, close.from, ref.to);
}

export function addObsidianAndBareLinks(collector: DecorationCollector, lineFrom: number): void {
  const line = collector.state.doc.lineAt(lineFrom);
  const wikilinks = findObsidianWikilinks(line.text);

  for (const link of wikilinks) {
    const from = line.from + link.from;
    const to = line.from + link.to;
    if (isInsideOrCrossingMath(from, to, collector.mathRanges)) continue;
    if (insideProtectedInlineSource(collector.state, from)) continue;

    const kind = isExternalDocumentLink(link.target) ? "external" : "document";
    const invalid = kind === "document" && !isMarkdownWikilinkTarget(link.target);
    // 双链整体作为一个可见对象替换，避免无别名时把完整目录路径撑满编辑区。
    // 选区碰到该对象即回退为源码，供用户编辑目标、分隔符或显示名。
    if (wikilinkSourceActive(collector, from, to)) continue;
    replaceInline(collector, from, to, new MarkdownWikilinkWidget(kind, link.target, link.displayLabel, from, invalid));
  }

  for (const link of findBareExternalLinks(line.text)) {
    if (wikilinks.some((wikilink) => link.from < wikilink.to && link.to > wikilink.from)) continue;
    const from = line.from + link.from;
    const to = line.from + link.to;
    if (isInsideOrCrossingMath(from, to, collector.mathRanges)) continue;
    if (insideProtectedInlineSource(collector.state, from)) continue;
    if (cursorInside(collector, from, to) || sourceSelected(collector, from, to)) continue;
    const attributes = { "data-mk-link-target": link.target };
    addMark(collector, from, to, "mk-cm-link mk-cm-link--external", attributes);
    addWidget(collector, from, new MarkdownLinkIconWidget("external", link.target), -1);
  }
}

export function addInlineMath(collector: DecorationCollector, lineFrom: number): void {
  const line = collector.state.doc.lineAt(lineFrom);
  if (insideFencedCode(collector.state, line.from)) return;

  for (const range of findInlineMarkdownMath(line.text)) {
    const from = line.from + range.from;
    const to = line.from + range.to;
    const contentFrom = line.from + range.contentFrom;
    const contentTo = line.from + range.contentTo;
    collector.mathRanges.push({ from, to });
    if (cursorInside(collector, from, to) || sourceSelected(collector, from, to)) {
      // 公式源码内的 `[...]` 会被 Markdown 语法树识别成引用链接。公式优先级
      // 更高：编辑源码时只保留普通文本外观，不能让内部方括号表现成文件链接。
      addMark(collector, from, to, "mk-cm-math-source");
      continue;
    }
    replaceInline(
      collector,
      from,
      to,
      new MarkdownMathWidget(
        collector.state.doc.sliceString(contentFrom, contentTo),
        false,
        contentFrom,
        !collector.state.readOnly,
      ),
    );
  }
}

export function addCommonHtml(collector: DecorationCollector, lineFrom: number): void {
  const line = collector.state.doc.lineAt(lineFrom);
  if (insideFencedCode(collector.state, line.from)) return;
  const stack: Array<{ name: string; contentFrom: number }> = [];
  for (const tag of markdownInlineHtmlTagRanges(line.text)) {
    const from = line.from + tag.from;
    const to = line.from + tag.to;
    if (cursorInside(collector, from, to) || sourceSelected(collector, from, to)) continue;
    if (tag.name === "br") {
      replaceInline(collector, from, to, new MarkdownBreakWidget());
    } else if (tag.closing) {
      hide(collector, from, to);
      const open = stack.pop();
      if (open && open.name === tag.name && open.contentFrom < from) {
        const className = `mk-cm-html-${tag.name === "b" ? "strong" : tag.name === "i" ? "em" : tag.name === "del" ? "s" : tag.name}`;
        addMark(collector, open.contentFrom, from, className);
      }
    } else {
      hide(collector, from, to);
      if (!tag.selfClosing) stack.push({ name: tag.name, contentFrom: to });
    }
    if (tag.name !== "br" && !tag.closing && tag.selfClosing) hide(collector, from, to);
  }
}

export function addRenderedSourceIndent(collector: DecorationCollector, lineFrom: number): void {
  const line = collector.state.doc.lineAt(lineFrom);
  if (insideFencedCode(collector.state, line.from)) return;
  const indentLength = markdownSourceIndentLength(line.text);
  if (indentLength === 0) return;
  if (sourceSelected(collector, line.from, line.to)) return;
  const { prefix } = splitMarkdownQuotePrefix(line.text);
  const start = line.from + prefix.length;
  addLine(collector, line.from, markdownSourceIndentClass(line.text));
  hide(collector, start, start + indentLength);
}

function lineHasParsedListMark(state: EditorState, from: number, to: number): boolean {
  let found = false;
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name !== "ListMark") return undefined;
      found = true;
      return false;
    },
  });
  return found;
}

function fallbackOrderedListValue(state: EditorState, lineNumber: number): number {
  const current = parseMarkdownSourceListLine(state.doc.line(lineNumber).text);
  if (!current?.ordered) return 1;

  const lines = [state.doc.line(lineNumber).text];
  for (let number = lineNumber - 1; number >= 1; number -= 1) {
    const text = state.doc.line(number).text;
    const previous = parseMarkdownSourceListLine(text);
    if (!previous || previous.level < current.level) break;
    lines.unshift(text);
  }
  return sourceOrderedListValue(lines, lines.length - 1);
}

export function addFallbackSourceList(collector: DecorationCollector, lineFrom: number): void {
  const state = collector.state;
  const line = state.doc.lineAt(lineFrom);
  if (insideFencedCode(state, line.from)) return;
  const sourceList = parseMarkdownSourceListLine(line.text, true);
  if (!sourceList) return;
  const markerFrom = line.from + sourceList.markerFrom;
  const markerTo = line.from + sourceList.markerTo;
  if (lineHasParsedListMark(state, markerFrom, markerTo)) return;

  addLine(collector, line.from, sourceList.ordered ? "mk-cm-list-line mk-cm-list-ordered" : "mk-cm-list-line");
  if (touchesSameLine(collector, markerFrom, markerTo) || sourceSelected(collector, line.from, line.to)) return;
  const widget = Decoration.replace({
    widget: sourceList.ordered
      ? new OrderedListWidget(
          sourceList.marker,
          fallbackOrderedListValue(state, line.number),
        )
      : new BulletWidget(sourceList.level),
  });
  const rangeTo = listMarkerRangeTo(state, markerTo);
  collector.decorations.push(widget.range(markerFrom, rangeTo));
  collector.atomics.push(widget.range(markerFrom, rangeTo));
}
