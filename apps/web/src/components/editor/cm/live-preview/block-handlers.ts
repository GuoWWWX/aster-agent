import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { isMermaidLanguage } from "../../../../lib/mermaid.js";
import { parseMarkdownCalloutHeader } from "@agent/markdown";
import { findBlockMarkdownMath } from "@agent/markdown";
import { parseHorizontalRuleText } from "@agent/markdown";
import {
  codeBlockIndentAttributeRange,
  codeBlockIndentClass,
  codeBlockIndentPtFromInfo,
  codeFenceLanguageFromInfo,
} from "../code-block-indent.js";
import { parseMarkdownSourceListLine } from "../source-indent.js";
import { selectionIntersectsRange, selectionOnLineNumber, selectionOnLines } from "../selection-utils.js";
import { BulletWidget, CopyCodeWidget, MarkdownCalloutIconWidget, OrderedListWidget, TaskCheckboxWidget } from "../widgets.js";
import {
  calloutCollapseState,
  isCalloutCollapsed,
  resetCalloutCollapsedEffect,
  setCalloutCollapsedEffect,
  toggleCalloutCollapsed,
} from "./callout-state.js";
import {
  addLine,
  addMark,
  addWidget,
  bulletDepth,
  cursorLine,
  extractFenceCodeText,
  hide,
  isInsideOrCrossingMath,
  listMarkerRangeTo,
  livePreviewProtectedRangesFacet,
  markDecoration,
  revealCursorLineSourceFacet,
  sourceSelected,
  taskSourceRange,
  touchesSameLine,
  trailingSpaceCount,
  type DecorationCollector,
} from "./collector.js";
import {
  addCommonHtml,
  addFallbackSourceList,
  addInlineMath,
  addObsidianAndBareLinks,
  addRelaxedEmphasis,
  addRelaxedStrong,
  addRenderedSourceIndent,
  handleHeading,
  handleInlineWrapper,
  handleLink,
  headingPattern,
} from "./inline-handlers.js";

function parsedOrderedListValue(state: EditorState, node: SyntaxNode, marker: string): number {
  const listItem = node.parent;
  const orderedList = listItem?.parent;
  if (!listItem || orderedList?.name !== "OrderedList") return Number.parseInt(marker, 10) || 1;

  let firstValue = 1;
  let itemIndex = 0;
  for (let child = orderedList.firstChild; child; child = child.nextSibling) {
    if (child.name !== "ListItem") continue;
    const listMark = child.getChild("ListMark");
    if (itemIndex === 0 && listMark) {
      firstValue = Number.parseInt(state.doc.sliceString(listMark.from, listMark.to), 10) || 1;
    }
    if (child.from === listItem.from) return firstValue + itemIndex;
    itemIndex += 1;
  }
  return Number.parseInt(marker, 10) || 1;
}

function handleQuoteMark(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  const state = collector.state;
  const line = state.doc.lineAt(ref.from);
  let block = ref.node.parent;
  while (block && block.name !== "Blockquote") block = block.parent;
  const firstLine = state.doc.lineAt(block?.from ?? line.from);
  const lastLine = state.doc.lineAt(Math.max(firstLine.from, Math.min(state.doc.length, (block?.to ?? line.to) - 1)));
  const firstPrefix = firstLine.text.match(/^\s*>[ \t]?/);
  const firstContentStart = firstLine.from + (firstPrefix?.[0].length ?? 0);
  const callout = parseMarkdownCalloutHeader(state.doc.sliceString(firstContentStart, firstLine.to));
  const isFirstLine = line.number === firstLine.number;
  const isLastLine = line.number === lastLine.number;
  const collapsed = callout?.fold
    ? isCalloutCollapsed(state, firstLine.from, callout.fold)
    : false;
  const classes = callout
    ? `mk-cm-quote-line mk-cm-callout-line mk-cm-callout-line--${callout.tone}${isFirstLine ? " mk-cm-callout-first" : ""}${isLastLine ? " mk-cm-callout-last" : ""}${collapsed && isFirstLine ? " mk-cm-callout-collapsed-summary" : ""}${collapsed && !isFirstLine ? " mk-cm-callout-collapsed" : ""}`
    : "mk-cm-quote-line";
  addLine(collector, line.from, classes);

  // 围栏首行的 QuoteMark 是 FencedCode 的前一个兄弟，其余行在 FencedCode 内。
  // 代码块进入源码态时统一保留真实引用前缀，不让普通引用的逐行 hide 再将它隐藏。
  const next = ref.node.nextSibling;
  let code = ref.node.parent?.name === "FencedCode"
    ? ref.node.parent
    : next?.name === "FencedCode" && state.doc.lineAt(next.from).from === line.from ? next : null;
  if (!code && ref.node.parent?.name === "Blockquote") {
    for (let sibling = ref.node.nextSibling; sibling; sibling = sibling.nextSibling) {
      if (state.doc.lineAt(sibling.from).from !== line.from) break;
      if (sibling.name === "FencedCode") {
        code = sibling;
        break;
      }
    }
  }
  if (code) {
    // `firstLine`/`lastLine` 上面表示的是整个 Blockquote。不能用它们判断
    // 代码块是否进入源码态，否则光标停在代码块前面的引用正文时，会让首行
    // 的 `>` 先显示出来，再被 FencedCode 的隐藏装饰盖掉，造成箭头跑位。
    const codeFirstLine = state.doc.lineAt(code.from);
    const codeLastLine = state.doc.lineAt(Math.min(code.to, state.doc.length));
    // 选中首行时，选区通常只覆盖围栏文本；FencedCode 节点从围栏内容起算，
    // 仅按节点区间判断会把 QuoteMark 误判为渲染态，导致隐藏的 `>` 被原生选区
    // 临时绘制到代码卡片里。按实际代码首尾行判断，保证前缀和首行同步进入源码态。
    const sourceVisible = cursorLine(collector, code.from, code.to)
      || sourceSelected(collector, code.from, code.to)
      || (collector.focused && (selectionOnLines(state, codeFirstLine.from, codeLastLine.to)
        || selectionOnLineNumber(state, line.number)
        || selectionIntersectsRange(state, line.from, line.to)));
    const prefixClass = callout ? "mk-cm-callout-code-prefix" : "mk-cm-quote-code-prefix";

    // 始终保留 QuoteMark 和其后空格的 DOM，只切换可见性。如果在渲染态用
    // replace 删掉它们，鼠标开始拖选时 CodeMirror 会在同一帧里先绘制旧选区、
    // 再重建行内 DOM，首行的 `>` 和围栏就会短暂被推进代码卡片。
    addLine(collector, line.from, "mk-cm-nested-code-prefix-layout");
    collector.decorations.push(markDecoration(`${prefixClass}${sourceVisible ? "" : " mk-cm-nested-code-prefix-hidden"}`).range(ref.from, ref.to));
    if (sourceVisible) {
      addLine(collector, line.from, callout ? "mk-cm-callout-code-source" : "mk-cm-quote-code-source");
    }
    return;
  }

  // 选中引用正文时同样露出 `>`，避免选区中混入渲染符号而无法直接修改。
  if (cursorLine(collector, ref.from, ref.to) || sourceSelected(collector, line.from, line.to)) return;
  hide(collector, ref.from, ref.to + trailingSpaceCount(state, ref.to, 1));
  if (!callout || !isFirstLine) return;
  const markerFrom = firstContentStart + callout.markerStart;
  const markerTo = firstContentStart + callout.markerEnd;
  const hasCustomTitle = Boolean(callout.title);
  addWidget(
    collector,
    markerFrom,
    new MarkdownCalloutIconWidget(
      callout.type,
      callout.tone,
      hasCustomTitle ? "" : callout.defaultTitle,
      callout.fold ? collapsed : undefined,
      callout.fold ? firstLine.from : undefined,
      callout.fold ? (view) => { toggleCalloutCollapsed(view, firstLine.from); } : undefined,
    ),
    -1,
  );
  if (hasCustomTitle) {
    hide(collector, markerFrom, markerTo);
    if (markerTo < firstLine.to) {
      collector.decorations.push(markDecoration("mk-cm-callout-title").range(markerTo, firstLine.to));
    }
  } else {
    hide(collector, markerFrom, firstLine.to);
  }
}

/**
 * 分隔线 `---` / `***` / `___`：光标不在这一行时把源码整行隐藏，只留 CSS 横线。
 * 光标在行上时还原成源码，让用户可以直接删除或修改。
 */
function handleHorizontalRule(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  const line = collector.state.doc.lineAt(ref.from);
  const editing = cursorLine(collector, ref.from, ref.to) || sourceSelected(collector, line.from, line.to);
  if (editing) return;
  addLine(collector, line.from, "mk-cm-hr");
  // 整行源码（`---`）替换成零宽内容，高度由 CSS 的 ::before 横线撑起来。
  hide(collector, line.from, line.to);
}

/**
 * 带文字居中分割线（如 `--- ABC` 或 `--- 阶段总结 ---`）：
 * 光标未处于行内时，隐藏前缀（及可选后缀），将整行渲染为两端延伸横线、中间文字留空格间隙的居中分割线；
 * 光标处于行内或被选中时，展开完整 Markdown 源码。
 */
function handleTextDivider(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  const state = collector.state;
  const line = state.doc.lineAt(ref.from);
  if (ref.from !== line.from || ref.to !== line.to) return;

  const quotePrefixMatch = line.text.match(/^\s*>[ \t]?/);
  const quoteOffset = quotePrefixMatch ? quotePrefixMatch[0].length : 0;
  const lineText = line.text.slice(quoteOffset);

  const parsed = parseHorizontalRuleText(lineText);
  if (!parsed) return;

  const editing = cursorLine(collector, line.from, line.to) || sourceSelected(collector, line.from, line.to);
  if (editing) return;

  const { prefix, text, suffix } = parsed;

  addLine(collector, line.from, "mk-cm-hr-text");
  const prefixStart = line.from + quoteOffset;
  const textStart = prefixStart + prefix.length;
  const textEnd = textStart + text.length;

  hide(collector, prefixStart, textStart);
  addMark(collector, textStart, textEnd, "mk-cm-hr-text-content");
  if (suffix) {
    hide(collector, textEnd, line.to);
  }
}

function handleListMark(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  const state = collector.state;
  const line = state.doc.lineAt(ref.from);
  const node = ref.node;
  const parentList = node.parent?.parent;
  const ordered = parentList?.name === "OrderedList";
  const taskRange = taskSourceRange(node);

  const quoted = /^\s*>[ \t]?/.test(line.text);
  const quoteClass = quoted ? " mk-cm-quote-list-line" : "";
  addLine(collector, line.from, `${ordered ? "mk-cm-list-line mk-cm-list-ordered" : "mk-cm-list-line"}${quoteClass}`);

  // 任务项用 TaskMarker 的复选框作为唯一符号，不能再额外留一个普通圆点。
  // `- [ ]` 作为一个整体判断：只有光标靠近这组标记时才一起显示源码，
  // 光标落在正文的其他位置不能单独露出前面的短横线。
  if (taskRange) {
    if (touchesSameLine(collector, taskRange.from, taskRange.to) || sourceSelected(collector, taskRange.from, taskRange.to)) return;
    hide(collector, ref.from, ref.to + trailingSpaceCount(state, ref.to, 1));
    return;
  }

  if (touchesSameLine(collector, ref.from, ref.to) || sourceSelected(collector, ref.from, listMarkerRangeTo(state, ref.to))) return;
  if (ref.from >= ref.to || ref.to > state.doc.length) return;
  if (state.doc.lineAt(ref.from).number !== state.doc.lineAt(ref.to).number) return;

  const sourceLevel = parseMarkdownSourceListLine(line.text)?.level ?? 0;
  const depth = Math.max(bulletDepth(node), sourceLevel);
  const marker = state.doc.sliceString(ref.from, ref.to);
  const widget = Decoration.replace({
    widget: ordered
      ? new OrderedListWidget(marker, parsedOrderedListValue(state, node, marker))
      : new BulletWidget(depth),
  });
  const rangeTo = listMarkerRangeTo(state, ref.to);
  collector.decorations.push(widget.range(ref.from, rangeTo));
  collector.atomics.push(widget.range(ref.from, rangeTo));
}

/**
 * 围栏代码块：只给每一行加类，**不做 replace**。
 *
 * 和 Obsidian 一致——代码块里 ``` 本身就是要看见的结构信息，藏掉反而让人分不清边界。
 * 行号范围必须先和可见区间取交集：一个 2000 行的代码块如果按 node.from/node.to 全量铺行装饰，
 * 一次滚动就会产生 2000 个装饰对象，可见区间优化就白做了。
 */
function handleFencedCode(collector: DecorationCollector, ref: SyntaxNodeRef, rangeFrom: number, rangeTo: number): void {
  const state = collector.state;
  const doc = state.doc;

  const firstLine = doc.lineAt(ref.from);
  const lastLine = doc.lineAt(Math.min(ref.to, doc.length));
  // 语言标记（```java 的 java）通过 data 属性交给 CSS 伪元素画在左上角。
  // 用属性而不是 widget：widget 会插进文档流占掉一行高度，把首行内容顶下去。
  const infoNode = ref.node.getChild("CodeInfo");
  const info = infoNode ? doc.sliceString(infoNode.from, infoNode.to).trim() : "";
  const language = codeFenceLanguageFromInfo(info);
  // Mermaid 被选中时与其他 Markdown 对象一样回退到源码；源码显示后继续
  // 保留整块行装饰，避免选区变化时背景卡片闪退。
  const editing = cursorLine(collector, ref.from, ref.to)
    || sourceSelected(collector, ref.from, ref.to)
    || (collector.focused && selectionOnLines(state, firstLine.from, lastLine.to));
  const indentClass = codeBlockIndentClass(codeBlockIndentPtFromInfo(info));
  const indented = indentClass ? ` ${indentClass}` : "";
  const indentAttribute = infoNode ? codeBlockIndentAttributeRange(doc.sliceString(infoNode.from, infoNode.to)) : null;
  // 代码行保留外层引用背景；QuoteMark 的显隐和可编辑前缀由 handleQuoteMark 处理。
  let calloutClass = "";
  const fenceLine = doc.lineAt(ref.from);
  const fencePrefix = fenceLine.text.match(/^\s*>[ \t]?/);
  if (fencePrefix) {
    for (let number = fenceLine.number; number >= 1; number -= 1) {
      const line = doc.line(number);
      const prefix = line.text.match(/^\s*>[ \t]?/);
      if (!prefix) break;
      const header = parseMarkdownCalloutHeader(line.text.slice(prefix[0].length));
      if (header) {
        calloutClass = ` mk-cm-callout-line mk-cm-callout-line--${header.tone}`;
        break;
      }
    }
  }
  const quoteClass = fencePrefix && !calloutClass ? " mk-cm-quote-line mk-cm-quote-code-line" : "";
  if (infoNode && indentAttribute) {
    hide(collector, infoNode.from + indentAttribute.from, infoNode.from + indentAttribute.to);
  }

  // mermaid 块在渲染态整块换成图。跨行 replace 只能由 StateField 提供
  // （CM 要在算视口前知道块高度），所以这里只打个标记，实际替换在
  // mermaidBlockField 里做。
  if (!editing && isMermaidLanguage(language)) return;

  // 行号范围先和可见区间取交集：一个两千行的代码块若按 node.from/node.to 全量铺行装饰，
  // 一次滚动就会产生两千个装饰对象，可见区间优化就白做了。
  const start = doc.lineAt(Math.max(ref.from, rangeFrom));
  const end = doc.lineAt(Math.min(Math.max(ref.to, ref.from), rangeTo));

  for (let lineNumber = start.number; lineNumber <= end.number; lineNumber += 1) {
    const line = doc.line(lineNumber);
    const isFirst = lineNumber === firstLine.number;
    const isLast = lineNumber === lastLine.number;
    const isFence = isFirst || isLast;

    if (isFence && !editing) {
      // 整行 replace 掉围栏。跨行装饰必须由 StateField 提供，所以这里只能
      // 逐行处理。引用里的 QuoteMark 需要始终留在 DOM 中，否则拖选围栏首行时
      // 它会在 replace/mark 切换的瞬间改变行宽。因此引用围栏只隐藏 `> ` 后的内容。
      const quotePrefixLength = line.text.match(/^\s*>[ \t]?/)?.[0].length ?? 0;
      hide(collector, line.from + quotePrefixLength, line.to);
      addLine(collector, line.from, `${isFirst
        ? `mk-cm-code-fence mk-cm-code-fence-first${indented}`
        : `mk-cm-code-fence mk-cm-code-fence-last${indented}`}${quoteClass}${calloutClass}`);
      continue;
    }

    // 编辑态和渲染态用同一套 mk-cm-code-line 背景/边框/内边距，卡片始终在，
    // 光标进出代码块时不会跳。编辑态下围栏行不再隐藏文字，直接显示 ``` 源码，
    // 首尾行仍然套 first/last 拿圆角。
    const edge = isFirst ? " mk-cm-code-first" : isLast ? " mk-cm-code-last" : "";
    addLine(collector, line.from, `mk-cm-code-line${edge}${indented}${quoteClass}${calloutClass}`);
  }

  // 语言标签只在非编辑态显示（避免与编辑态首行的 ```lang 文本重叠）；
  // 复制按钮始终挂在围栏首行末尾绝对定位在右上角，鼠标 hover 时呈现，编辑源码时也能便捷复制。
  if (firstLine.from >= rangeFrom && firstLine.from <= rangeTo) {
    if (!editing && language) {
      collector.decorations.push(
        Decoration.line({ attributes: { "data-code-language": language } }).range(firstLine.from),
      );
    }
    const codeText = extractFenceCodeText(state, ref.from, ref.to);
    if (codeText) {
      collector.decorations.push(
        Decoration.widget({ widget: new CopyCodeWidget(codeText), side: 1 }).range(firstLine.to),
      );
    }
  }
}

/** GFM 会为列表开头的 `[ ]` / `[x]` 生成专用 TaskMarker，正文方括号不会命中。 */
function handleTaskMarker(collector: DecorationCollector, ref: SyntaxNodeRef): void {
  const marker = collector.state.doc.sliceString(ref.from, ref.to);
  if (!/^\[(?: |x|X)\]$/.test(marker)) return;
  // 用行级判定：字符级 touches(pad=1) 会向外扩一格，光标停在上一行末尾就会跨行误触发。
  const sourceRange = taskSourceRange(ref.node) ?? ref;
  const line = collector.state.doc.lineAt(ref.from);
  if (touchesSameLine(collector, sourceRange.from, sourceRange.to) || sourceSelected(collector, line.from, line.to)) return;
  const widget = Decoration.replace({ widget: new TaskCheckboxWidget((marker[1] ?? "").toLowerCase() === "x") });
  collector.decorations.push(widget.range(ref.from, ref.to));
  collector.atomics.push(widget.range(ref.from, ref.to));
}

function buildDecorations(view: EditorView): { decorations: DecorationSet; atomics: DecorationSet } {
  const state = view.state;
  const collector: DecorationCollector = {
    state,
    focused: view.hasFocus && !state.readOnly,
    revealFullLine: state.facet(revealCursorLineSourceFacet),
    protectedRanges: state.facet(livePreviewProtectedRangesFacet),
    decorations: [],
    atomics: [],
    // 块级公式的内容行仍会进入 Markdown 语法树。先登记完整范围，确保其中
    // 的 `[...]`、`[[...]]` 等字符不会再被链接装饰层隐藏或变成可跳转对象。
    mathRanges: findBlockMarkdownMath(state.doc.toString()).map(({ from, to }) => ({ from, to })),
  };
  const tree = syntaxTree(state);

  for (const { from, to } of view.visibleRanges) {
    const firstLine = state.doc.lineAt(from);
    const lastLine = state.doc.lineAt(to);
    for (let lineNumber = firstLine.number; lineNumber <= lastLine.number; lineNumber += 1) {
      const lineFrom = state.doc.line(lineNumber).from;
      addInlineMath(collector, lineFrom);
      addCommonHtml(collector, lineFrom);
      addRenderedSourceIndent(collector, lineFrom);
      addFallbackSourceList(collector, lineFrom);
      addObsidianAndBareLinks(collector, lineFrom);
      addRelaxedStrong(collector, lineFrom, tree);
      addRelaxedEmphasis(collector, lineFrom, tree);
    }
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const name = ref.name;

        const heading = headingPattern.exec(name);
        if (heading) {
          handleHeading(collector, ref, Number(heading[1]));
          return;
        }

        if (isInsideOrCrossingMath(ref.from, ref.to, collector.mathRanges)
          && (name === "StrongEmphasis" || name === "Emphasis" || name === "Strikethrough" || name === "InlineCode" || name === "Link" || name === "LinkReference")) return;

        switch (name) {
          case "StrongEmphasis":
            handleInlineWrapper(collector, ref, "EmphasisMark", "mk-cm-strong");
            return;
          case "Emphasis":
            handleInlineWrapper(collector, ref, "EmphasisMark", "mk-cm-em");
            return;
          case "Strikethrough":
            handleInlineWrapper(collector, ref, "StrikethroughMark", "mk-cm-strike");
            return;
          case "InlineCode":
            handleInlineWrapper(collector, ref, "CodeMark", "mk-cm-inline-code");
            return;
          case "TaskMarker":
            handleTaskMarker(collector, ref);
            return;
          case "Link":
          case "LinkReference":
            handleLink(collector, ref);
            return;
          case "QuoteMark":
            handleQuoteMark(collector, ref);
            return;
          case "HorizontalRule":
            handleHorizontalRule(collector, ref);
            return;
          case "Paragraph":
            handleTextDivider(collector, ref);
            return;
          case "ListMark":
            handleListMark(collector, ref);
            return;
          case "FencedCode":
            handleFencedCode(collector, ref, from, to);
            return;
          default:
            return;
        }
      },
    });
  }

  // 第二个参数 true 让 CM 自己排序：同一个节点会同时产出 line / mark / replace 三种装饰，
  // 手工维护 RangeSetBuilder 要求的严格升序几乎必漏，排错成本远高于这里多一次排序。
  return {
    decorations: Decoration.set(collector.decorations, true),
    atomics: Decoration.set(collector.atomics, true),
  };
}

class LivePreviewPlugin {
  decorations: DecorationSet;
  /**
   * 只放被隐藏的 replace 区间，绝不能直接把 decorations 整个交给 atomicRanges。
   *
   * atomicRanges 的判定是「pos 落在任一区间内部就弹开」，而 mark 装饰覆盖的是
   * `**加粗**` 的整段可见文本——一并交上去的话，光标根本无法停进加粗文字中间，
   * 表现为「点了没反应／方向键直接跳过整个词」。
   */
  atomics: DecorationSet;
  /** 组合输入期间跳过的重建要在组合结束后补上，否则装饰会一直停在打字前的状态。 */
  private pendingRebuild = false;

  constructor(view: EditorView) {
    const built = buildDecorations(view);
    this.decorations = built.decorations;
    this.atomics = built.atomics;
  }

  update(update: ViewUpdate): void {
    const readOnlyChanged = update.startState.readOnly !== update.state.readOnly;

    // IME 组合期绝对不能重建装饰：重建会替换 contenteditable 里的 DOM 节点，
    // 微软拼音/搜狗的候选框依附在这些节点上，一换就被强制中断，表现为掉字、候选消失。
    // 但位置还是要跟着改动走，否则组合结束时会拿到越界区间直接抛错。
    if (update.view.composing) {
      if (update.docChanged) {
        this.decorations = this.decorations.map(update.changes);
        this.atomics = this.atomics.map(update.changes);
      }
      this.pendingRebuild = true;
      return;
    }

    const calloutFoldChanged = update.transactions.some((transaction) => (
      transaction.effects.some((effect) => effect.is(setCalloutCollapsedEffect) || effect.is(resetCalloutCollapsedEffect))
    ));
    const protectedRangesChanged = update.startState.facet(livePreviewProtectedRangesFacet)
      !== update.state.facet(livePreviewProtectedRangesFacet);
    if (this.pendingRebuild || update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged || readOnlyChanged || calloutFoldChanged || protectedRangesChanged) {
      this.pendingRebuild = false;
      const built = buildDecorations(update.view);
      this.decorations = built.decorations;
      this.atomics = built.atomics;
      // 选区触发源码态时，围栏文本和代码行 class 会在同一轮切换。主动排一次
      // measure，避免浏览器沿用切换前的原生选区矩形；引用前缀本身则始终保留
      // 在 DOM 中，只切换 visibility，不再参与这次重排。
      if (update.selectionSet || update.focusChanged || readOnlyChanged) update.view.requestMeasure();
    }
  }
}

const livePreviewViewPlugin = ViewPlugin.fromClass(LivePreviewPlugin, {
  decorations: (plugin) => plugin.decorations,
  provide: (plugin) =>
    EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomics ?? Decoration.none),
});

export const livePreviewPlugin: Extension = [
  calloutCollapseState,
  livePreviewViewPlugin,
  EditorView.domEventHandlers({
    mousedown(event, view) {
      const eventTarget = event.target instanceof Element
        ? event.target.closest(".mk-cm-quote-code-prefix, .mk-cm-callout-code-prefix")
        : null;
      const line = event.target instanceof Element
        ? event.target.closest(".cm-line.mk-cm-quote-code-line, .cm-line.mk-cm-callout-line")
        : null;
      // 箭头右侧到代码卡片左边是可编辑的引用沟槽，即使点在空白处也应定位到 `>`。
      if (!eventTarget && line) {
        const lineBox = line.getBoundingClientRect();
        const cardLeft = Number.parseFloat(getComputedStyle(line, "::after").left) + lineBox.left;
        if (event.clientX >= lineBox.left && event.clientX < cardLeft) {
          const from = view.posAtDOM(line, 0) + 1;
          view.dispatch({ selection: { anchor: from }, userEvent: "select.pointer" });
          view.focus();
          event.preventDefault();
          return true;
        }
      }
      // 某些 WebView 会把点击空白沟槽的 target 直接交给编辑器根节点；再用坐标反查源码行。
      if (!eventTarget) {
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position !== null) {
          const sourceLine = view.state.doc.lineAt(position);
          const domAtPosition = view.domAtPos(position).node;
          const sourceLineElement = domAtPosition instanceof Element
            ? domAtPosition.closest(".cm-line.mk-cm-quote-code-line, .cm-line.mk-cm-callout-line")
            : domAtPosition.parentElement?.closest(".cm-line.mk-cm-quote-code-line, .cm-line.mk-cm-callout-line");
          const lineBox = sourceLineElement?.getBoundingClientRect();
          const cardLeft = sourceLineElement
            ? Number.parseFloat(getComputedStyle(sourceLineElement, "::after").left) + (lineBox?.left ?? 0)
            : Number.POSITIVE_INFINITY;
          if (sourceLineElement && /^\s*>[ \t]?/.test(sourceLine.text) && event.clientX < cardLeft) {
            view.dispatch({ selection: { anchor: sourceLine.from + 1 }, userEvent: "select.pointer" });
            view.focus();
            event.preventDefault();
            return true;
          }
        }
      }
      if (!eventTarget) return false;
      // 负 text-indent 会让浏览器按“代码正文”命中；把前缀区域显式映射回 `>` 的真实位置。
      const from = view.posAtDOM(eventTarget, 0) + 1;
      view.dispatch({ selection: { anchor: from }, userEvent: "select.pointer" });
      view.focus();
      event.preventDefault();
      return true;
    },
  }),
];
