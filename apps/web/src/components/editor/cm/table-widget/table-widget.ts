import { EditorView, WidgetType } from "@codemirror/view";
import {
  applyTableOperation,
  clearTableSelection,
  pasteTableTsv,
  serializeMarkdownTable,
  tableOperationFocus,
  tableSelectionBounds,
  tableSelectionCoversWholeTable,
  tableSelectionToTsv,
  type MarkdownTable,
  type TableOperation,
  type TableSelection,
} from "../markdown-table.js";
import { TableCellCompositionGuard } from "../table-cell-edit.js";
import { setTableWidthModeEffect, tableContextChangeEvent, type TableWidthMode } from "../table-display-settings.js";
import { createReadonlyTableView } from "../table-readonly-view.js";
import { createTableReorderInteraction } from "../table-reorder-interaction.js";
import { measuredBlockWidget } from "../widget-dom.js";
import { editTableSourceEffect, selectWholeTableEffect } from "../widget-effects.js";
import { createTableCellElement } from "./cell-editor.js";
import { createTableContextMenuController } from "./context-menu.js";
import { createTableDragHandlesController } from "./drag-handles.js";
import { createTableToolbar } from "./toolbar.js";

/** GFM 表格的可编辑渲染态 widget。草稿只在提交时一次性写回 Markdown。 */
export class TableWidget extends WidgetType {
  private readonly cleanups = new WeakMap<HTMLElement, () => void>();
  constructor(
    private readonly model: MarkdownTable,
    private readonly source: string,
    private readonly tableFrom: number,
    private readonly tableTo: number,
    private readonly widthMode: TableWidthMode,
    private readonly documentSelectedRows: readonly number[],
    private readonly selectedFromToolbar: boolean,
    private readonly editable: boolean,
  ) {
    super();
  }

  override eq(other: TableWidget): boolean {
    return this.hasSameRenderedTable(other)
      && other.documentSelectedRows.length === this.documentSelectedRows.length
      && other.documentSelectedRows.every((row, index) => row === this.documentSelectedRows[index]);
  }

  override updateDOM(dom: HTMLElement, _view: EditorView, previous: TableWidget): boolean {
    if (!this.hasSameRenderedTable(previous)) return false;
    const cleanup = previous.cleanups.get(dom);
    if (cleanup) {
      this.cleanups.set(dom, cleanup);
      previous.cleanups.delete(dom);
    }
    if (!this.selectedFromToolbar) this.applyDocumentSelectedRows(dom);
    return true;
  }

  private hasSameRenderedTable(other: TableWidget): boolean {
    return other.source === this.source
      && other.tableFrom === this.tableFrom
      && other.tableTo === this.tableTo
      && other.widthMode === this.widthMode
      && other.selectedFromToolbar === this.selectedFromToolbar
      && other.editable === this.editable;
  }

  private applyDocumentSelectedRows(dom: HTMLElement): void {
    const selectedRows = new Set(this.documentSelectedRows);
    dom.querySelectorAll<HTMLElement>("th[data-table-row], td[data-table-row]").forEach((element) => {
      element.classList.toggle("mk-table-selected", selectedRows.has(Number(element.dataset.tableRow)));
    });
  }

  /** 阅读模式只保留表格渲染，不能进入单元格、拖拽或源码操作。 */
  private createReadonlyDOM(view: EditorView): HTMLElement {
    const rendered = createReadonlyTableView(view, {
      model: this.model, tableFrom: this.tableFrom, tableTo: this.tableTo, widthMode: this.widthMode,
      applyDocumentSelectedRows: element => this.applyDocumentSelectedRows(element),
    });
    this.cleanups.set(rendered.element, rendered.dispose);
    return rendered.element;
  }

  override toDOM(view: EditorView): HTMLElement {
    if (!this.editable) return this.createReadonlyDOM(view);
    const wrapper = document.createElement("div");
    wrapper.className = "mk-cm-table-wrapper";
    wrapper.dataset.tableFrom = String(this.tableFrom);
    wrapper.tabIndex = 0;
    const container = measuredBlockWidget(wrapper, "table");
    wrapper.addEventListener("pointerdown", (event) => event.stopPropagation());
    const announceTableContext = () => {
      (view.dom.parentElement ?? view.dom).dispatchEvent(new CustomEvent(tableContextChangeEvent, {
        bubbles: true,
        detail: { tableFrom: this.tableFrom },
      }));
    };
    wrapper.addEventListener("pointerdown", announceTableContext, true);
    wrapper.addEventListener("focusin", announceTableContext);

    let cellDrag: {
      pointerId: number;
      anchor: { row: number; column: number };
      focus: { row: number; column: number };
      dragged: boolean;
    } | null = null;

    const extendDocumentSelectionThroughRow = (event: MouseEvent) => {
      if ((event.buttons & 1) === 0 || cellDrag) return;
      const cell = document.elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("th[data-table-row], td[data-table-row]");
      if (!cell || !wrapper.contains(cell)) return;
      const renderedRow = Number(cell.dataset.tableRow);
      if (!Number.isInteger(renderedRow) || renderedRow < 0) return;

      queueMicrotask(() => {
        const selection = view.state.selection.main;
        if (selection.empty || (selection.anchor > this.tableFrom && selection.anchor < this.tableTo)) return;
        const sourceLineIndex = renderedRow === 0 ? 0 : renderedRow + 1;
        const firstLine = view.state.doc.lineAt(this.tableFrom);
        const sourceLineNumber = firstLine.number + sourceLineIndex;
        if (sourceLineNumber > view.state.doc.lines) return;
        const sourceLine = view.state.doc.line(sourceLineNumber);
        const head = selection.anchor <= this.tableFrom ? sourceLine.to : sourceLine.from;
        if (selection.head !== head) view.dispatch({ selection: { anchor: selection.anchor, head } });
      });
    };

    let draft: MarkdownTable = {
      rows: this.model.rows.map((row) => [...row]),
      alignments: [...this.model.alignments],
      ...(this.model.columnWeights ? { columnWeights: [...this.model.columnWeights] } : {}),
    };
    let dirty = false;
    const composition = new TableCellCompositionGuard();
    const animationFrameIds = new Set<number>();
    const scheduleFrame = (callback: FrameRequestCallback) => {
      const id = requestAnimationFrame((time) => {
        animationFrameIds.delete(id);
        callback(time);
      });
      animationFrameIds.add(id);
    };
    let active: { row: number; column: number } | null = null;
    let selection: TableSelection | null = null;
    let wholeTableSelected = false;
    let clearingToolbarSelection = false;
    const clearSelectedFromToolbar = () => {
      if (!this.selectedFromToolbar || clearingToolbarSelection) return;
      clearingToolbarSelection = true;
      scheduleFrame(() => view.dispatch({ effects: selectWholeTableEffect.of(null) }));
    };
    // 默认按表格内容收缩，避免只有少量列时无意义地铺满编辑区。
    let wrapsContent = this.widthMode === "content";

    const focusCell = (row: number, column: number, selectAll = false) => {
      scheduleFrame(() => {
        const current = view.dom.querySelector<HTMLTextAreaElement>(
          `.mk-cm-table-wrapper[data-table-from="${this.tableFrom}"] .mk-cm-table-input[data-table-row="${row}"][data-table-column="${column}"]`,
        );
        if (!current) return;
        current.hidden = false;
        current.parentElement?.querySelector<HTMLElement>(".mk-cm-table-cell-content")?.classList.add("is-editing");
        current.focus();
        if (selectAll) {
          current.select();
        } else {
          const len = current.value.length;
          current.setSelectionRange(len, len);
        }
      });
    };

    const commit = (focus?: { row: number; column: number }) => {
      const previous = active;
      if (!dirty) {
        if (focus) focusCell(focus.row, focus.column, true);
        else if (previous) {
          const input = wrapper.querySelector<HTMLTextAreaElement>(`.mk-cm-table-input[data-table-row="${previous.row}"][data-table-column="${previous.column}"]`);
          if (input) input.hidden = true;
          input?.parentElement?.querySelector<HTMLElement>(".mk-cm-table-cell-content")?.classList.remove("is-editing");
        }
        return;
      }
      const insert = serializeMarkdownTable(draft);
      dirty = false;
      if (insert !== this.source) view.dispatch({ changes: { from: this.tableFrom, to: this.tableTo, insert } });
      if (focus) focusCell(focus.row, focus.column);
    };

    const cancel = () => {
      draft = {
        rows: this.model.rows.map((row) => [...row]),
        alignments: [...this.model.alignments],
        ...(this.model.columnWeights ? { columnWeights: [...this.model.columnWeights] } : {}),
      };
      dirty = false;
      wrapper.querySelectorAll<HTMLTextAreaElement>(".mk-cm-table-input").forEach((input) => {
        const row = Number(input.dataset.tableRow);
        const column = Number(input.dataset.tableColumn);
        input.value = draft.rows[row]?.[column] ?? "";
        input.hidden = true;
        input.parentElement?.querySelector<HTMLElement>(".mk-cm-table-cell-content")?.classList.remove("is-editing");
      });
      active = null;
    };

    let refreshToolbar = () => {};
    const updateSelection = (next: TableSelection, selectWholeTable = false) => {
      if (next.kind === "range") {
        const bounds = tableSelectionBounds(draft, next);
        const isWholeRow = bounds.top === bounds.bottom
          && bounds.left === 0
          && bounds.right === draft.alignments.length - 1;
        const isWholeColumn = bounds.left === bounds.right
          && bounds.top === 0
          && bounds.bottom === draft.rows.length - 1;
        selection = isWholeRow && !isWholeColumn
          ? { kind: "row", index: bounds.top }
          : isWholeColumn && !isWholeRow
            ? { kind: "column", index: bounds.left }
            : next;
      } else {
        selection = next;
      }
      wholeTableSelected = selectWholeTable;
      if (!selectWholeTable) clearSelectedFromToolbar();
      wrapper.classList.toggle("is-toolbar-selected", wholeTableSelected);
      wrapper.querySelectorAll(".mk-table-selected").forEach((element) => element.classList.remove("mk-table-selected"));
      const bounds = tableSelectionBounds(draft, selection);
      wrapper.querySelectorAll<HTMLElement>("th[data-table-row][data-table-column], td[data-table-row][data-table-column]").forEach((element) => {
        const row = Number(element.dataset.tableRow);
        const column = Number(element.dataset.tableColumn);
        if (row >= bounds.top && row <= bounds.bottom && column >= bounds.left && column <= bounds.right) {
          element.classList.add("mk-table-selected");
        }
      });
      refreshToolbar();
    };

    const clearSelection = () => {
      selection = null;
      wholeTableSelected = false;
      wrapper.classList.remove("is-toolbar-selected");
      clearSelectedFromToolbar();
      wrapper.querySelectorAll(".mk-table-selected").forEach((element) => element.classList.remove("mk-table-selected"));
      refreshToolbar();
    };

    const cellAtPoint = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y)
        ?.closest<HTMLElement>("th[data-table-row][data-table-column], td[data-table-row][data-table-column]");
      if (!target || !wrapper.contains(target)) return null;
      const row = Number(target.dataset.tableRow);
      const column = Number(target.dataset.tableColumn);
      return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : null;
    };
    const updateCellDrag = (event: PointerEvent) => {
      if (!cellDrag || event.pointerId !== cellDrag.pointerId) return;
      const next = cellAtPoint(event.clientX, event.clientY);
      if (!next || (next.row === cellDrag.focus.row && next.column === cellDrag.focus.column)) return;
      cellDrag.focus = next;
      const dragged = next.row !== cellDrag.anchor.row || next.column !== cellDrag.anchor.column;
      cellDrag.dragged = cellDrag.dragged || dragged;
      updateSelection({ kind: "range", anchor: cellDrag.anchor, focus: next });
    };
    const finishCellDrag = (event: PointerEvent, cancelled = false) => {
      if (!cellDrag || event.pointerId !== cellDrag.pointerId) return;
      if (!cancelled) updateCellDrag(event);
      const completed = cellDrag;
      cellDrag = null;
      if (completed.dragged) wrapper.focus({ preventScroll: true });
      else if (!cancelled) {
        focusCell(completed.anchor.row, completed.anchor.column);
      }
    };
    const cancelCellDrag = (event: PointerEvent) => finishCellDrag(event, true);
    wrapper.addEventListener("pointermove", updateCellDrag);

    const dispatchOperation = (operation: TableOperation, focus: { row: number; column: number }) => {
      const next = applyTableOperation(draft, operation);
      const insert = serializeMarkdownTable(next);
      view.dispatch({ changes: { from: this.tableFrom, to: this.tableTo, insert } });
      const nextFocus = tableOperationFocus(draft, operation, focus);
      focusCell(nextFocus.row, nextFocus.column);
    };

    const table = document.createElement("table");
    table.className = "mk-cm-table";
    const displayWeights = draft.columnWeights?.map((weight) => Math.max(3, weight)) ?? [];
    const hasDistinctWeights = displayWeights.some((weight) => weight !== displayWeights[0]);
    if (hasDistinctWeights) {
      const colgroup = document.createElement("colgroup");
      const totalWeight = displayWeights.reduce((sum, w) => sum + w, 0);
      displayWeights.forEach((weight) => {
        const col = document.createElement("col");
        if (totalWeight > 0) {
          col.style.width = `${((weight / totalWeight) * 100).toFixed(2)}%`;
        }
        colgroup.append(col);
      });
      table.append(colgroup);
    }
    const tableScroll = document.createElement("div");
    tableScroll.className = "mk-cm-table-scroll";

    const selected = () => selection ?? {
      kind: "cell" as const,
      anchor: active ?? { row: 0, column: 0 },
      focus: active ?? { row: 0, column: 0 },
    };
    const selectionOrigin = () => {
      const bounds = tableSelectionBounds(draft, selected());
      return { row: bounds.top, column: bounds.left };
    };
    const selectionIsWholeTable = () => tableSelectionCoversWholeTable(draft, selected());
    const selectionClipboardText = () => selectionIsWholeTable()
      ? serializeMarkdownTable(draft)
      : tableSelectionToTsv(draft, selected());
    const removeWholeTable = () => {
      view.dispatch({
        changes: { from: this.tableFrom, to: this.tableTo, insert: "" },
        selection: { anchor: this.tableFrom },
        scrollIntoView: true,
      });
      view.focus();
    };
    const replaceTable = (next: MarkdownTable, nextSelection?: TableSelection) => {
      draft = next;
      dirty = false;
      if (nextSelection) selection = nextSelection;
      view.dispatch({
        changes: { from: this.tableFrom, to: this.tableTo, insert: serializeMarkdownTable(next) },
      });
      const origin = nextSelection ? tableSelectionBounds(next, nextSelection) : null;
      if (origin) focusCell(origin.top, origin.left);
    };

    const { beginReorderDrag, updateReorderDrag, finishReorderDrag, cancelReorderDrag, clearDragPreview } = createTableReorderInteraction({
      table, wrapper, getTable: () => draft, isDirty: () => dirty, commit, replaceTable, updateSelection,
    });
    const dragHandles = createTableDragHandlesController({
      wrapper,
      table,
      tableScroll,
      beginReorderDrag,
    });

    const toolbarController = createTableToolbar({
      getDraft: () => draft,
      getSelection: () => selection,
      getWrapsContent: () => wrapsContent,
      setWrapsContent: (next) => { wrapsContent = next; },
      dispatchOperation,
      onShowSource: () => {
        const insert = serializeMarkdownTable(draft);
        view.dispatch({
          ...(dirty && insert !== this.source ? { changes: { from: this.tableFrom, to: this.tableTo, insert } } : {}),
          selection: { anchor: this.tableFrom },
          effects: editTableSourceEffect.of(this.tableFrom),
          scrollIntoView: true,
        });
        view.focus();
      },
      onSelectWholeTable: () => {
        view.dispatch({ effects: selectWholeTableEffect.of(this.tableFrom) });
      },
      onWidthModeChange: (nextMode) => {
        wrapper.classList.toggle("is-wrap", nextMode === "content");
        view.dispatch({
          effects: setTableWidthModeEffect.of({ scope: "table", tableFrom: this.tableFrom, mode: nextMode }),
        });
        announceTableContext();
        scheduleFrame(dragHandles.positionAll);
      },
    });
    refreshToolbar = toolbarController.refreshToolbar;
    wrapper.classList.toggle("is-wrap", wrapsContent);
    wrapper.append(toolbarController.toolbar);

    const copySelection = async () => {
      await navigator.clipboard.writeText(selectionClipboardText());
    };
    const cutSelection = async () => {
      await copySelection();
      if (selectionIsWholeTable()) {
        removeWholeTable();
        return;
      }
      replaceTable(clearTableSelection(draft, selected()), selected());
    };
    const pasteSelection = async () => {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const result = pasteTableTsv(draft, selectionOrigin(), text);
      replaceTable(result.table, result.selection);
    };

    const contextMenuController = createTableContextMenuController({
      getDraft: () => draft,
      getSelection: () => selection,
      updateSelection,
      dispatchOperation,
      onCut: cutSelection,
      onCopy: copySelection,
      onPaste: pasteSelection,
    });

    const hasNativeInputSelection = (event: ClipboardEvent) => {
      const input = event.target instanceof HTMLInputElement ? event.target : null;
      return Boolean(input && input.selectionStart !== input.selectionEnd);
    };
    wrapper.addEventListener("copy", (event) => {
      if (hasNativeInputSelection(event)) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", selectionClipboardText());
    });
    wrapper.addEventListener("cut", (event) => {
      if (hasNativeInputSelection(event)) return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", selectionClipboardText());
      if (selectionIsWholeTable()) {
        removeWholeTable();
        return;
      }
      replaceTable(clearTableSelection(draft, selected()), selected());
    });
    wrapper.addEventListener("paste", (event) => {
      if (event.target instanceof HTMLInputElement) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      event.preventDefault();
      const result = pasteTableTsv(draft, selectionOrigin(), text);
      replaceTable(result.table, result.selection);
    });
    wrapper.addEventListener("keydown", (event) => {
      if (event.target instanceof HTMLInputElement) return;
      if ((event.key === "Delete" || event.key === "Backspace") && selection) {
        event.preventDefault();
        replaceTable(clearTableSelection(draft, selection), selection);
      } else if (event.key === "Escape") {
        contextMenuController.close();
      }
    });

    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const insideContextMenu = contextMenuController.contains(target);
      const insideTableWidthControls = target instanceof Element
        && Boolean(target.closest("[data-mk-table-width-controls]"));
      if (contextMenuController.isOpen() && !insideContextMenu) contextMenuController.close();
      if (!wrapper.contains(target) && !insideContextMenu && !insideTableWidthControls) {
        clearSelection();
        // 此时仍处在 pointerdown 捕获阶段。提前 blur/commit 会重建表格 DOM，
        // 让 CodeMirror 随后的坐标换算落到下一行；交给浏览器的正常焦点切换提交即可。
      }
    };
    const closeOnScroll = () => contextMenuController.close();
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("pointermove", extendDocumentSelectionThroughRow, true);
    document.addEventListener("mousemove", extendDocumentSelectionThroughRow, true);
    document.addEventListener("pointermove", updateReorderDrag, true);
    document.addEventListener("pointerup", finishCellDrag, true);
    document.addEventListener("pointercancel", cancelCellDrag, true);
    document.addEventListener("pointerup", finishReorderDrag, true);
    document.addEventListener("pointercancel", cancelReorderDrag, true);
    window.addEventListener("scroll", closeOnScroll, true);
    wrapper.addEventListener("pointerover", dragHandles.revealColumnFromPointer);
    this.cleanups.set(container, () => {
      contextMenuController.close();
      clearDragPreview();
      animationFrameIds.forEach((id) => cancelAnimationFrame(id));
      animationFrameIds.clear();
      dragHandles.dispose();
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("pointermove", extendDocumentSelectionThroughRow, true);
      document.removeEventListener("mousemove", extendDocumentSelectionThroughRow, true);
      document.removeEventListener("pointermove", updateReorderDrag, true);
      document.removeEventListener("pointerup", finishCellDrag, true);
      document.removeEventListener("pointercancel", cancelCellDrag, true);
      document.removeEventListener("pointerup", finishReorderDrag, true);
      document.removeEventListener("pointercancel", cancelReorderDrag, true);
      window.removeEventListener("scroll", closeOnScroll, true);
      wrapper.removeEventListener("pointerdown", announceTableContext, true);
      wrapper.removeEventListener("focusin", announceTableContext);
      wrapper.removeEventListener("pointerover", dragHandles.revealColumnFromPointer);
      tableScroll.removeEventListener("scroll", dragHandles.positionAll);
    });

    const buildRow = (rowIndex: number, isHeader: boolean): HTMLTableRowElement => {
      const tr = document.createElement("tr");
      draft.rows[rowIndex]?.forEach((_, colIndex) => {
        const el = document.createElement(isHeader ? "th" : "td");
        el.dataset.tableRow = String(rowIndex);
        el.dataset.tableColumn = String(colIndex);
        const alignment = draft.alignments[colIndex] ?? "none";
        if (alignment !== "none") {
          el.style.textAlign = alignment;
        }
        const weight = draft.columnWeights?.[colIndex];
        if (weight !== undefined) {
          el.style.minWidth = `${Math.max(72, Math.min(320, weight * 24))}px`;
        }
        el.append(createTableCellElement({
          row: rowIndex,
          column: colIndex,
          alignment,
          view,
          composition,
          getDraft: () => draft,
          setDraftValue: (r, c, value) => {
            draft.rows[r]![c] = value;
            dirty = true;
          },
          getActive: () => active,
          setActive: (next) => { active = next; },
          isDirty: () => dirty,
          getSelection: () => selection,
          commit,
          cancel,
          focusCell,
          updateSelection,
          startCellDrag: (pointerId, anchor) => {
            cellDrag = { pointerId, anchor, focus: anchor, dragged: false };
          },
          openContextMenu: contextMenuController.open,
        }));
        if (isHeader) dragHandles.registerHeaderCell(colIndex, el);
        if (colIndex === 0) dragHandles.registerRowFirstCell(rowIndex, el);
        tr.appendChild(el);
      });
      dragHandles.registerRowElement(rowIndex, tr);
      return tr;
    };

    if (draft.rows.length > 0) {
      const thead = document.createElement("thead");
      thead.appendChild(buildRow(0, true));
      table.appendChild(thead);
    }

    if (draft.rows.length > 1) {
      const tbody = document.createElement("tbody");
      for (let i = 1; i < draft.rows.length; i++) {
        tbody.appendChild(buildRow(i, false));
      }
      table.appendChild(tbody);
    }

    tableScroll.appendChild(table);
    wrapper.append(tableScroll, dragHandles.columnDragLayer, dragHandles.rowDragLayer);
    tableScroll.addEventListener("scroll", dragHandles.positionAll);
    dragHandles.observe();
    scheduleFrame(dragHandles.positionAll);
    if (this.selectedFromToolbar) {
      updateSelection({
        kind: "range",
        anchor: { row: 0, column: 0 },
        focus: {
          row: draft.rows.length - 1,
          column: Math.max(draft.alignments.length, ...draft.rows.map((row) => row.length)) - 1,
        },
      }, this.selectedFromToolbar);
      if (this.selectedFromToolbar) scheduleFrame(() => wrapper.focus({ preventScroll: true }));
    } else if (this.documentSelectedRows.length > 0) {
      this.applyDocumentSelectedRows(wrapper);
    }
    return container;
  }

  override destroy(dom: HTMLElement): void {
    this.cleanups.get(dom)?.();
    this.cleanups.delete(dom);
  }

  override ignoreEvent(): boolean {
    return true;
  }
}
