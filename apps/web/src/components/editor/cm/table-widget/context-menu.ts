import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  ArrowUpToLine,
  ClipboardPaste,
  Columns3,
  Copy,
  Rows3,
  Scissors,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  tableSelectionBounds,
  type MarkdownTable,
  type TableCellPosition,
  type TableOperation,
  type TableSelection,
} from "../markdown-table.js";
import { iconMarkup } from "../widget-dom.js";

export function createTableContextMenuController(options: {
  getDraft: () => MarkdownTable;
  getSelection: () => TableSelection | null;
  updateSelection: (next: TableSelection, selectWholeTable?: boolean) => void;
  dispatchOperation: (operation: TableOperation, focus: TableCellPosition) => void;
  onCut: () => Promise<void>;
  onCopy: () => Promise<void>;
  onPaste: () => Promise<void>;
}) {
  const {
    getDraft,
    getSelection,
    updateSelection,
    dispatchOperation,
    onCut,
    onCopy,
    onPaste,
  } = options;

  let contextMenu: HTMLElement | null = null;

  const close = () => {
    contextMenu?.remove();
    contextMenu = null;
  };

  const contains = (target: Node): boolean => Boolean(contextMenu?.contains(target));
  const isOpen = (): boolean => contextMenu !== null;

  const open = (row: number, column: number, x: number, y: number) => {
    close();
    const draft = getDraft();
    const selection = getSelection();
    const currentBounds = selection ? tableSelectionBounds(draft, selection) : null;
    if (!currentBounds
      || row < currentBounds.top || row > currentBounds.bottom
      || column < currentBounds.left || column > currentBounds.right) {
      updateSelection({ kind: "cell", anchor: { row, column }, focus: { row, column } });
    }

    const menu = document.createElement("div");
    menu.className = "mk-table-context-menu";
    menu.setAttribute("role", "menu");
    const separator = () => {
      const element = document.createElement("div");
      element.className = "mk-table-context-separator";
      element.setAttribute("role", "separator");
      menu.append(element);
    };
    const item = (label: string, icon: LucideIcon, action: () => void | Promise<void>, disabled = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mk-table-context-item";
      button.setAttribute("role", "menuitem");
      button.disabled = disabled;
      button.innerHTML = `${iconMarkup(icon)}<span>${label}</span>`;
      button.addEventListener("click", () => {
        close();
        void action();
      });
      menu.append(button);
    };

    item("剪切", Scissors, onCut);
    item("复制", Copy, onCopy);
    item("粘贴", ClipboardPaste, onPaste);
    separator();
    item("选中当前行", Rows3, () => updateSelection({ kind: "row", index: row }));
    item("选中当前列", Columns3, () => updateSelection({ kind: "column", index: column }));
    separator();
    item("在上方插入行", ArrowUpToLine, () => dispatchOperation(
      { type: "insert-row", index: row, side: "above" },
      { row, column },
    ));
    item("在下方插入行", ArrowDownToLine, () => dispatchOperation(
      { type: "insert-row", index: row, side: "below" },
      { row: row + 1, column },
    ));
    item("在左侧插入列", ArrowLeftToLine, () => dispatchOperation(
      { type: "insert-column", index: column, side: "left" },
      { row, column },
    ));
    item("在右侧插入列", ArrowRightToLine, () => dispatchOperation(
      { type: "insert-column", index: column, side: "right" },
      { row, column: column + 1 },
    ));
    separator();
    item("向左移动列", ArrowLeft, () => dispatchOperation(
      { type: "move-column", index: column, direction: "left" },
      { row, column: column - 1 },
    ), column <= 0);
    item("向右移动列", ArrowRight, () => dispatchOperation(
      { type: "move-column", index: column, direction: "right" },
      { row, column: column + 1 },
    ), column >= draft.alignments.length - 1);
    item("删除当前行", Trash2, () => dispatchOperation(
      { type: "delete-row", index: row },
      { row: Math.min(row, draft.rows.length - 2), column },
    ), draft.rows.length <= 1);
    item("删除当前列", Trash2, () => dispatchOperation(
      { type: "delete-column", index: column },
      { row, column: Math.min(column, draft.alignments.length - 2) },
    ), draft.alignments.length <= 1);

    document.body.append(menu);
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - height - 6))}px`;
    contextMenu = menu;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  };

  return { open, close, contains, isOpen };
}
