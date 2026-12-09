import { GripHorizontal, GripVertical } from "lucide-react";
import { iconMarkup } from "../widget-dom.js";

export function createTableDragHandlesController(options: {
  wrapper: HTMLElement;
  table: HTMLTableElement;
  tableScroll: HTMLElement;
  beginReorderDrag: (kind: "column" | "row", index: number, event: PointerEvent) => void;
}) {
  const { wrapper, table, tableScroll, beginReorderDrag } = options;

  const columnDragLayer = document.createElement("div");
  columnDragLayer.className = "mk-table-column-drag-layer";
  const rowDragLayer = document.createElement("div");
  rowDragLayer.className = "mk-table-row-drag-layer";
  const columnElements = new Map<number, HTMLTableCellElement>();
  const rowElements = new Map<number, HTMLTableRowElement>();
  const columnDragHandles = new Map<number, HTMLButtonElement>();
  const rowDragHandles = new Map<number, HTMLButtonElement>();
  const columnHandleHideTimers = new Map<number, number>();
  const rowHandleHideTimers = new Map<number, number>();

  const setColumnDragHandleVisible = (column: number, visible: boolean) => {
    const handle = columnDragHandles.get(column);
    if (!handle || handle.hidden) return;
    const pending = columnHandleHideTimers.get(column);
    if (pending !== undefined) window.clearTimeout(pending);
    if (visible) {
      handle.classList.add("is-visible");
      return;
    }
    columnHandleHideTimers.set(column, window.setTimeout(() => {
      if (!handle.matches(":hover")) handle.classList.remove("is-visible");
    }, 120));
  };

  const setRowDragHandleVisible = (row: number, visible: boolean) => {
    const handle = rowDragHandles.get(row);
    if (!handle || handle.hidden) return;
    const pending = rowHandleHideTimers.get(row);
    if (pending !== undefined) window.clearTimeout(pending);
    if (visible) {
      handle.classList.add("is-visible");
      return;
    }
    rowHandleHideTimers.set(row, window.setTimeout(() => {
      if (!handle.matches(":hover")) handle.classList.remove("is-visible");
    }, 120));
  };

  const positionColumnDragHandles = () => {
    const wrapperBounds = wrapper.getBoundingClientRect();
    const scrollBounds = tableScroll.getBoundingClientRect();
    columnDragHandles.forEach((handle, column) => {
      const columnElement = columnElements.get(column);
      if (!columnElement) return;
      const columnBounds = columnElement.getBoundingClientRect();
      const isVisible = columnBounds.right > scrollBounds.left && columnBounds.left < scrollBounds.right;
      handle.hidden = !isVisible;
      if (!isVisible) handle.classList.remove("is-visible");
      handle.style.left = `${Math.round(columnBounds.left - wrapperBounds.left + columnBounds.width / 2)}px`;
      handle.style.top = `${Math.round(scrollBounds.top - wrapperBounds.top - 10)}px`;
    });
  };

  const positionRowDragHandles = () => {
    const wrapperBounds = wrapper.getBoundingClientRect();
    const scrollBounds = tableScroll.getBoundingClientRect();
    rowDragHandles.forEach((handle, row) => {
      const rowElement = rowElements.get(row);
      if (!rowElement) return;
      const rowBounds = rowElement.getBoundingClientRect();
      const isVisible = rowBounds.right > scrollBounds.left && rowBounds.left < scrollBounds.right;
      handle.hidden = !isVisible;
      if (!isVisible) handle.classList.remove("is-visible");
      handle.style.top = `${Math.round(rowBounds.top - wrapperBounds.top + rowBounds.height / 2)}px`;
    });
  };

  const positionAll = () => {
    positionColumnDragHandles();
    positionRowDragHandles();
  };

  const dragHandleResizeObserver = new ResizeObserver(positionAll);

  const buildDragHandle = (kind: "column" | "row", index: number) => {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = `mk-table-${kind}-drag-handle`;
    handle.dataset.tooltip = kind === "column" ? "拖动列" : "拖动行";
    handle.setAttribute("aria-label", kind === "column" ? `拖动第 ${index + 1} 列` : `拖动第 ${index + 1} 行`);
    handle.innerHTML = iconMarkup(kind === "column" ? GripHorizontal : GripVertical);
    handle.addEventListener("pointerdown", (event) => beginReorderDrag(kind, index, event));
    if (kind === "column") {
      handle.addEventListener("pointerenter", () => setColumnDragHandleVisible(index, true));
      handle.addEventListener("pointerleave", () => setColumnDragHandleVisible(index, false));
    } else {
      handle.addEventListener("pointerenter", () => setRowDragHandleVisible(index, true));
      handle.addEventListener("pointerleave", () => setRowDragHandleVisible(index, false));
    }
    return handle;
  };

  const registerHeaderCell = (colIndex: number, el: HTMLTableCellElement) => {
    const columnHandle = buildDragHandle("column", colIndex);
    columnElements.set(colIndex, el);
    columnDragHandles.set(colIndex, columnHandle);
    columnDragLayer.append(columnHandle);
    el.addEventListener("pointerenter", () => setColumnDragHandleVisible(colIndex, true));
    el.addEventListener("pointerleave", () => setColumnDragHandleVisible(colIndex, false));
  };

  const registerRowFirstCell = (rowIndex: number, el: HTMLTableCellElement) => {
    const rowHandle = buildDragHandle("row", rowIndex);
    rowDragHandles.set(rowIndex, rowHandle);
    rowDragLayer.append(rowHandle);
    el.addEventListener("pointerenter", () => setRowDragHandleVisible(rowIndex, true));
    el.addEventListener("pointerleave", () => setRowDragHandleVisible(rowIndex, false));
  };

  const registerRowElement = (rowIndex: number, tr: HTMLTableRowElement) => {
    rowElements.set(rowIndex, tr);
  };

  const revealColumnFromPointer = (event: PointerEvent) => {
    if (!(event.target instanceof Element)) return;
    const columnCell = event.target.closest<HTMLTableCellElement>("th[data-table-column]");
    if (!columnCell || !table.contains(columnCell)) return;
    setColumnDragHandleVisible(Number(columnCell.dataset.tableColumn), true);
  };

  const observe = () => {
    dragHandleResizeObserver.observe(wrapper);
  };

  const dispose = () => {
    dragHandleResizeObserver.disconnect();
    columnDragHandles.forEach((_, column) => {
      const pending = columnHandleHideTimers.get(column);
      if (pending !== undefined) window.clearTimeout(pending);
    });
    rowDragHandles.forEach((_, row) => {
      const pending = rowHandleHideTimers.get(row);
      if (pending !== undefined) window.clearTimeout(pending);
    });
  };

  return {
    columnDragLayer,
    rowDragLayer,
    registerHeaderCell,
    registerRowFirstCell,
    registerRowElement,
    revealColumnFromPointer,
    positionAll,
    observe,
    dispose,
  };
}
