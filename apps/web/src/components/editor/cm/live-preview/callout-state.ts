import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { parseMarkdownCalloutHeader } from "@agent/markdown";

export type CalloutCollapseChange = {
  from: number;
  collapsed: boolean;
};

/** 点击 Callout 标题后的显隐状态。位置会随正文编辑映射，不写回 Markdown 源码。 */
export const setCalloutCollapsedEffect = StateEffect.define<CalloutCollapseChange>();
/** 文档切换时不能把上一个文件的展开状态带到新文件。 */
export const resetCalloutCollapsedEffect = StateEffect.define<void>();
/** 焦点离开编辑区时，即使选区仍停在 Frontmatter，也恢复属性卡片。 */
export const renderFrontmatterEffect = StateEffect.define<void>();

export const calloutCollapseState = StateField.define<ReadonlyMap<number, boolean>>({
  create: () => new Map(),
  update: (value, transaction) => {
    let next = value;
    if (transaction.docChanged && value.size > 0) {
      const mapped = new Map<number, boolean>();
      for (const [from, collapsed] of value) {
        const mappedFrom = transaction.changes.mapPos(from, 1);
        if (mappedFrom >= 0 && mappedFrom <= transaction.state.doc.length) mapped.set(mappedFrom, collapsed);
      }
      next = mapped;
    }
    for (const effect of transaction.effects) {
      if (effect.is(resetCalloutCollapsedEffect)) return new Map();
      if (!effect.is(setCalloutCollapsedEffect)) continue;
      if (next === value) next = new Map(value);
      (next as Map<number, boolean>).set(effect.value.from, effect.value.collapsed);
    }
    return next;
  },
});

export function isCalloutCollapsed(state: EditorState, from: number, defaultFold: "collapsed" | "expanded" | undefined): boolean {
  return state.field(calloutCollapseState, false)?.get(from) ?? defaultFold === "collapsed";
}

export function calloutAtLine(state: EditorState, lineFrom: number) {
  const line = state.doc.lineAt(lineFrom);
  if (line.from !== lineFrom) return undefined;
  const prefix = line.text.match(/^\s*>[ \t]?/);
  return parseMarkdownCalloutHeader(line.text.slice(prefix?.[0].length ?? 0));
}

export function toggleCalloutCollapsed(view: EditorView, from: number): boolean {
  if (from > view.state.doc.length) return false;
  const callout = calloutAtLine(view.state, from);
  if (!callout?.fold) return false;
  view.dispatch({
    effects: setCalloutCollapsedEffect.of({
      from,
      collapsed: !isCalloutCollapsed(view.state, from, callout.fold),
    }),
  });
  view.requestMeasure();
  return true;
}
