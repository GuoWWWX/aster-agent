import type { GitWorkingTreeChange } from "@agent/protocol";
import { useState, type ReactElement } from "react";

const PAGE_SIZE = 50;

export function GitChangePage({ changes, focusPath = null, renderChange }: {
  changes: readonly GitWorkingTreeChange[];
  focusPath?: string | null;
  renderChange: (change: GitWorkingTreeChange) => ReactElement;
}): ReactElement {
  const [cursor, setCursor] = useState<{ path: string | null; page: number }>({ path: null, page: 0 });
  const last = Math.max(0, Math.ceil(changes.length / PAGE_SIZE) - 1);
  let page = Math.min(cursor.page, last);
  // Follow keyboard navigation and requests to open a file from another pane.
  if (cursor.path !== focusPath || cursor.page !== page) {
    const index = focusPath === null ? -1 : changes.findIndex(change => change.path === focusPath);
    if (index >= 0) page = Math.floor(index / PAGE_SIZE);
    setCursor({ path: focusPath, page });
  }
  const start = page * PAGE_SIZE;
  return (
    <>
      {last > 0 ? (
        <div className="flex items-center justify-between gap-2 px-1.5 py-1 text-xs text-[var(--app-muted-foreground)]">
          <button type="button" disabled={page === 0} className="disabled:opacity-40"
            onClick={() => setCursor({ path: focusPath, page: page - 1 })}>上一页</button>
          <span>{start + 1}–{Math.min(start + PAGE_SIZE, changes.length)} / {changes.length}</span>
          <button type="button" disabled={page === last} className="disabled:opacity-40"
            onClick={() => setCursor({ path: focusPath, page: page + 1 })}>下一页</button>
        </div>
      ) : null}
      {changes.slice(start, start + PAGE_SIZE).map(renderChange)}
    </>
  );
}
