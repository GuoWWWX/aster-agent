import { redo, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import {
  tableCellPointerSelection,
  type MarkdownTable,
  type TableAlignment,
  type TableCellPosition,
  type TableSelection,
} from "../markdown-table.js";
import type { TableCellCompositionGuard } from "../table-cell-edit.js";
import { renderTableInlineMarkdown } from "../table-inline-renderer.js";

export function createTableCellElement(options: {
  row: number;
  column: number;
  alignment: TableAlignment;
  view: EditorView;
  composition: TableCellCompositionGuard;
  getDraft: () => MarkdownTable;
  setDraftValue: (row: number, column: number, value: string) => void;
  getActive: () => TableCellPosition | null;
  setActive: (next: TableCellPosition | null) => void;
  isDirty: () => boolean;
  getSelection: () => TableSelection | null;
  commit: (focus?: TableCellPosition) => void;
  cancel: () => void;
  focusCell: (row: number, column: number, selectAll?: boolean) => void;
  updateSelection: (next: TableSelection, selectWholeTable?: boolean) => void;
  startCellDrag: (pointerId: number, anchor: TableCellPosition) => void;
  openContextMenu: (row: number, column: number, x: number, y: number) => void;
}): HTMLDivElement {
  const {
    row,
    column,
    alignment,
    view,
    composition,
    getDraft,
    setDraftValue,
    getActive,
    setActive,
    isDirty,
    getSelection,
    commit,
    cancel,
    focusCell,
    updateSelection,
    startCellDrag,
    openContextMenu,
  } = options;

  const cell = document.createElement("div");
  cell.className = "mk-cm-table-cell";
  const initialValue = getDraft().rows[row]?.[column] ?? "";
  const rendered = renderTableInlineMarkdown(initialValue);
  rendered.dataset.tableRow = String(row);
  rendered.dataset.tableColumn = String(column);
  rendered.tabIndex = 0;
  rendered.setAttribute("aria-label", `第 ${row + 1} 行，第 ${column + 1} 列`);
  if (alignment !== "none") {
    rendered.style.textAlign = alignment;
  }

  const input = document.createElement("textarea");
  input.className = "mk-cm-table-input";
  input.hidden = true;
  input.value = initialValue;
  input.dataset.tableRow = String(row);
  input.dataset.tableColumn = String(column);
  input.setAttribute("aria-label", `第 ${row + 1} 行，第 ${column + 1} 列`);
  if (alignment !== "none") {
    input.style.textAlign = alignment;
  }

  input.addEventListener("focus", () => {
    setActive({ row, column });
    updateSelection({ kind: "cell", anchor: { row, column }, focus: { row, column } });
  });
  input.addEventListener("pointerdown", (event) => {
    const active = getActive();
    if (active && (active.row !== row || active.column !== column) && isDirty()) {
      event.preventDefault();
      event.stopPropagation();
      commit({ row, column });
    }
  });
  input.addEventListener("input", () => {
    if (!composition.acceptsInput) {
      input.value = getDraft().rows[row]?.[column] ?? "";
      return;
    }
    setDraftValue(row, column, input.value);
  });
  input.addEventListener("compositionstart", () => composition.start());
  input.addEventListener("compositionend", () => {
    if (composition.end() === "cancelled") {
      input.value = getDraft().rows[row]?.[column] ?? "";
      return;
    }
    setDraftValue(row, column, input.value);
    if (document.activeElement !== input) commit();
  });
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    const modifier = event.ctrlKey || event.metaKey;
    if (!isDirty() && modifier && event.key.toLowerCase() === "z") {
      event.preventDefault();
      (event.shiftKey ? redo : undo)(view);
      focusCell(row, column);
    } else if (!isDirty() && modifier && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo(view);
      focusCell(row, column);
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !composition.composing && !event.isComposing) {
      event.preventDefault();
      input.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      composition.cancel();
      cancel();
      input.blur();
    }
  });
  input.addEventListener("blur", () => {
    if (!composition.composing) commit();
    const active = getActive();
    if (active?.row === row && active.column === column) setActive(null);
  });

  rendered.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const active = getActive();
    if (active && (active.row !== row || active.column !== column) && isDirty()) {
      commit({ row, column });
      return;
    }
    const nextSelection = tableCellPointerSelection(getSelection(), { row, column }, event.shiftKey);
    if (nextSelection.kind === "range") {
      updateSelection(nextSelection);
      rendered.focus();
      return;
    }

    const anchor = { row, column };
    startCellDrag(event.pointerId, anchor);
    updateSelection(nextSelection);
  });
  rendered.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      focusCell(row, column);
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const rect = rendered.getBoundingClientRect();
      openContextMenu(row, column, rect.left + 8, rect.top + 8);
    }
  });
  rendered.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenu(row, column, event.clientX, event.clientY);
  });
  input.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenu(row, column, event.clientX, event.clientY);
  });

  cell.append(rendered, input);
  return cell;
}
