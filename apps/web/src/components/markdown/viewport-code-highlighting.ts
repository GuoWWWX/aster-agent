import { DocInput } from "@codemirror/language";
import { StateEffect, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { TreeFragment, type Parser, type PartialParse, type Tree } from "@lezer/common";
import { highlightTree, type Highlighter } from "@lezer/highlight";

const PARSE_AHEAD = 2_000;
const PARSE_BUDGET_MS = 3;
const parsed = StateEffect.define<Tree>();

// A read-only chat block has no editing commands that need a full syntax tree.
// Keep the original source for copying and selection. Parse only through the
// viewport plus a small margin, reusing the prefix when scrolling further.
export function viewportCodeHighlighting(parser: Parser, style: Highlighter): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet = Decoration.none;
    private tree: Tree | null = null;
    private through = 0;
    private frame: number | null = null;
    private pending: PartialParse | null = null;
    private target = 0;
    private readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      this.schedule();
    }

    update(update: ViewUpdate): void {
      let changed = update.viewportChanged || update.docChanged;
      if (update.docChanged) {
        // A pure append keeps parsed fragments and unfinished work valid.
        update.changes.iterChangedRanges(from => {
          if (from === update.startState.doc.length) return;
          this.tree = null;
          this.pending = null;
          this.through = 0;
        });
      }
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) {
          if (effect.is(parsed)) {
            this.tree = effect.value;
            changed = true;
          }
        }
      }
      if (!changed) return;
      const ranges: Range<Decoration>[] = [];
      if (this.tree) {
        for (const range of this.view.visibleRanges) {
          if (range.from >= this.tree.length) break;
          highlightTree(this.tree, style, (from, to, classes) => {
            ranges.push(Decoration.mark({ class: classes }).range(from, to));
          }, range.from, range.to);
        }
      }
      this.decorations = Decoration.set(ranges);
      this.schedule();
    }

    private schedule(): void {
      if (this.frame !== null || this.view.viewport.to <= this.through) return;
      this.frame = requestAnimationFrame(this.advance);
    }

    private advance = (): void => {
      this.frame = null;
      if (this.view.viewport.to <= this.through) {
        this.pending = null;
        return;
      }
      const deadline = performance.now() + PARSE_BUDGET_MS;
      if (!this.pending) {
        this.target = Math.min(this.view.state.doc.length, this.view.viewport.to + PARSE_AHEAD);
        const fragments = this.tree ? TreeFragment.addTree(this.tree, [], true) : [];
        this.pending = parser.startParse(new DocInput(this.view.state.doc), fragments);
        if (this.target < this.view.state.doc.length) this.pending.stopAt(this.target);
      }
      do {
        const tree = this.pending.advance();
        if (tree) {
          this.pending = null;
          this.through = this.target;
          this.view.dispatch({ effects: parsed.of(tree) });
          return;
        }
      } while (performance.now() < deadline);
      this.schedule();
    };

    destroy(): void {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.pending = null;
    }
  }, { decorations: (plugin) => plugin.decorations });
}
