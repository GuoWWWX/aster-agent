import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  ArrowUpToLine,
  Code2,
  Table2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TableWidthModeIcon } from "../../table-width-mode-icon.js";
import type {
  MarkdownTable,
  TableCellPosition,
  TableOperation,
  TableSelection,
} from "../markdown-table.js";
import type { TableWidthMode } from "../table-display-settings.js";
import { iconMarkup } from "../widget-dom.js";

export function tableWidthModeIconMarkup(mode: TableWidthMode): string {
  return renderToStaticMarkup(createElement(TableWidthModeIcon, { mode, width: 16, height: 16 }));
}

export function makeTableToolButton(
  label: string,
  icon: LucideIcon | string,
  onClick: () => void,
  disabled = false,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mk-table-tool-button";
  button.dataset.tooltip = label;
  button.setAttribute("aria-label", label);
  button.disabled = disabled;
  button.innerHTML = typeof icon === "string" ? icon : iconMarkup(icon);
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return button;
}

export function createTableToolbar(options: {
  getDraft: () => MarkdownTable;
  getSelection: () => TableSelection | null;
  getWrapsContent: () => boolean;
  setWrapsContent: (next: boolean) => void;
  dispatchOperation: (operation: TableOperation, focus: TableCellPosition) => void;
  onShowSource: () => void;
  onSelectWholeTable: () => void;
  onWidthModeChange: (nextMode: TableWidthMode) => void;
}): {
  toolbar: HTMLDivElement;
  refreshToolbar: () => void;
} {
  const {
    getDraft,
    getSelection,
    getWrapsContent,
    setWrapsContent,
    dispatchOperation,
    onShowSource,
    onSelectWholeTable,
    onWidthModeChange,
  } = options;

  const toolbar = document.createElement("div");
  toolbar.className = "mk-table-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "表格操作");

  const sourceButton = makeTableToolButton("编辑 Markdown 源码", Code2, onShowSource);
  const selectTableButton = makeTableToolButton("选中整张表格", Table2, onSelectWholeTable);
  toolbar.append(selectTableButton);

  const columnTools = document.createElement("div");
  columnTools.className = "mk-table-toolbar-group";
  columnTools.dataset.tools = "column";
  const columnIndex = () => {
    const selection = getSelection();
    return selection?.kind === "column" ? selection.index : -1;
  };
  const insertColumnLeftButton = makeTableToolButton("在左侧插入列", ArrowLeftToLine, () => dispatchOperation(
    { type: "insert-column", index: columnIndex(), side: "left" },
    { row: 0, column: columnIndex() },
  ));
  const insertColumnRightButton = makeTableToolButton("在右侧插入列", ArrowRightToLine, () => dispatchOperation(
    { type: "insert-column", index: columnIndex(), side: "right" },
    { row: 0, column: columnIndex() + 1 },
  ));
  const moveColumnLeftButton = makeTableToolButton("向左移动列", ArrowLeft, () => dispatchOperation(
    { type: "move-column", index: columnIndex(), direction: "left" },
    { row: 0, column: columnIndex() - 1 },
  ));
  const moveColumnRightButton = makeTableToolButton("向右移动列", ArrowRight, () => dispatchOperation(
    { type: "move-column", index: columnIndex(), direction: "right" },
    { row: 0, column: columnIndex() + 1 },
  ));
  const deleteColumnButton = makeTableToolButton("删除列", Trash2, () => dispatchOperation(
    { type: "delete-column", index: columnIndex() },
    { row: 0, column: Math.min(columnIndex(), getDraft().alignments.length - 2) },
  ));
  columnTools.append(
    insertColumnLeftButton,
    insertColumnRightButton,
    moveColumnLeftButton,
    moveColumnRightButton,
    deleteColumnButton,
  );

  const rowTools = document.createElement("div");
  rowTools.className = "mk-table-toolbar-group";
  rowTools.dataset.tools = "row";
  const rowIndex = () => {
    const selection = getSelection();
    return selection?.kind === "row" ? selection.index : -1;
  };
  const insertRowAboveButton = makeTableToolButton("在上方插入行", ArrowUpToLine, () => dispatchOperation(
    { type: "insert-row", index: rowIndex(), side: "above" },
    { row: rowIndex(), column: 0 },
  ));
  const insertRowBelowButton = makeTableToolButton("在下方插入行", ArrowDownToLine, () => dispatchOperation(
    { type: "insert-row", index: rowIndex(), side: "below" },
    { row: rowIndex() + 1, column: 0 },
  ));
  const deleteRowButton = makeTableToolButton("删除行", Trash2, () => dispatchOperation(
    { type: "delete-row", index: rowIndex() },
    { row: Math.max(0, Math.min(rowIndex(), getDraft().rows.length - 2)), column: 0 },
  ));
  rowTools.append(
    insertRowAboveButton,
    insertRowBelowButton,
    deleteRowButton,
  );

  const toolbarEnd = document.createElement("div");
  toolbarEnd.className = "mk-table-toolbar-end";
  const currentTableWidthMode = () => getWrapsContent() ? "content" : "window";
  const nextTableWidthMode = () => currentTableWidthMode() === "content" ? "window" : "content";
  const currentTableWidthModeLabel = () => currentTableWidthMode() === "window" ? "根据窗口调整布局" : "根据内容调整布局";
  const nextTableWidthModeLabel = () => nextTableWidthMode() === "window" ? "根据窗口调整布局" : "根据内容调整布局";
  const tableWidthModeTooltip = () => `当前：${currentTableWidthModeLabel()}；点击切换为${nextTableWidthModeLabel()}`;
  const wrapButton = makeTableToolButton(
    tableWidthModeTooltip(),
    tableWidthModeIconMarkup(currentTableWidthMode()),
    () => {
      const nextMode = nextTableWidthMode();
      setWrapsContent(nextMode === "content");
      const label = tableWidthModeTooltip();
      wrapButton.dataset.tooltip = label;
      wrapButton.setAttribute("aria-label", label);
      wrapButton.innerHTML = tableWidthModeIconMarkup(currentTableWidthMode());
      onWidthModeChange(nextMode);
    },
  );
  wrapButton.classList.add("mk-table-width-mode-button");
  toolbarEnd.append(wrapButton, sourceButton);
  toolbar.append(columnTools, rowTools, toolbarEnd);

  const refreshToolbar = () => {
    const draft = getDraft();
    const selection = getSelection();
    const column = selection?.kind === "column" ? selection.index : -1;
    const row = selection?.kind === "row" ? selection.index : -1;
    columnTools.hidden = column < 0;
    rowTools.hidden = row < 0;
    moveColumnLeftButton.disabled = column <= 0;
    moveColumnRightButton.disabled = column < 0 || column >= draft.alignments.length - 1;
    deleteColumnButton.disabled = column < 0 || draft.alignments.length <= 1;
    insertRowAboveButton.disabled = row < 0;
    deleteRowButton.disabled = row < 0 || draft.rows.length <= 1;
  };

  refreshToolbar();

  return { toolbar, refreshToolbar };
}
