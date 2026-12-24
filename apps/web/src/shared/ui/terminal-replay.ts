/** Lightweight VT transcript projection for historical PTY output only.
 * We do not interpret terminal escape sequences as HTML or create live terminals for old command cards.
 * Bounds prevent a malformed CSI coordinate from allocating an unbounded buffer. */
const MAX_ROWS = 4096;
const MAX_COLUMNS = 1024;

type ScreenLine = { cells: string[]; touched: boolean };

function charDisplayWidth(codePoint: number): number {
  // Combining marks and zero-width formatters take no cell width.
  if (
    codePoint === 0 ||
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x1ab0 && codePoint <= 0x1aff) ||
    (codePoint >= 0x1dc0 && codePoint <= 0x1dff) ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x20d0 && codePoint <= 0x20ff) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f) ||
    (codePoint >= 0xfe20 && codePoint <= 0xfe2f)
  ) return 0;
  // Common East Asian Wide / Fullwidth and Emoji blocks occupy two terminal columns.
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    codePoint === 0x2329 || codePoint === 0x232a ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3040 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) return 2;
  return 1;
}

function clearOverlappedWideCell(cells: string[], col: number): void {
  if (cells[col] === "" && col > 0) cells[col - 1] = " ";
  if (col + 1 < cells.length && cells[col + 1] === "") cells[col + 1] = " ";
}

export function visiblePtyTranscript(raw: string, command?: string, screenRows = 32): string {
  const lines: ScreenLine[] = [{ cells: [], touched: true }];
  let row = 0, column = 0, screenTop = 0, savedRow = 0, savedColumn = 0;
  let seenClear = false;
  const screenHeight = Math.max(1, Math.min(300, screenRows));
  const lineAt = (r: number): ScreenLine => {
    while (lines.length <= r) lines.push({ cells: [], touched: false });
    return lines[r]!;
  };
  const move = (r: number, c: number): void => {
    row = Math.max(0, Math.min(MAX_ROWS - 1, r));
    column = Math.max(0, Math.min(MAX_COLUMNS - 1, c));
    lineAt(row);
  };
  const nextLine = (): void => {
    if (row >= screenTop + screenHeight - 1) screenTop = Math.min(MAX_ROWS - screenHeight, screenTop + 1);
    move(row + 1, 0);
    lineAt(row).touched = true;
  };
  const put = (value: string, width: number): void => {
    const line = lineAt(row);
    line.touched = true;
    const cells = line.cells;
    if (width === 0) {
      const target = column > 0 && cells[column - 1] === "" ? column - 2 : column - 1;
      if (target >= 0 && cells[target] !== undefined) cells[target] += value;
      return;
    }
    while (cells.length < column) cells.push(" ");
    if (width === 2) {
      if (column >= MAX_COLUMNS - 1) return;
      clearOverlappedWideCell(cells, column);
      clearOverlappedWideCell(cells, column + 1);
      cells[column] = value;
      cells[column + 1] = "";
      column = Math.min(MAX_COLUMNS - 1, column + 2);
      return;
    }
    clearOverlappedWideCell(cells, column);
    cells[column] = value;
    column = Math.min(MAX_COLUMNS - 1, column + 1);
  };
  const clearLine = (mode: number): void => {
    const line = lineAt(row);
    const cells = line.cells;
    if (mode === 2) line.cells = [];
    else if (mode === 1) {
      if (column + 1 < cells.length && cells[column + 1] === "") cells[column + 1] = " ";
      for (let c = 0; c <= column && c < cells.length; c++) cells[c] = " ";
    } else {
      if (column < cells.length && cells[column] === "" && column > 0) cells[column - 1] = " ";
      cells.length = Math.min(cells.length, column);
    }
  };
  for (let i = 0; i < raw.length;) {
    const ch = raw[i++]!;
    if (ch === "\x1b") {
      const introducer = raw[i++];
      if (introducer === "[") {
        let params = "";
        while (i < raw.length && !/[@-~]/u.test(raw[i]!)) params += raw[i++]!;
        if (i >= raw.length) break;
        const final = raw[i++]!;
        if (/^[?>!]/u.test(params)) continue;
        const values = params.split(";").map(value => Number.parseInt(value, 10) || 0);
        const n = Math.max(1, Math.min(MAX_ROWS, values[0] || 1));
        switch (final) {
          case "H": case "f": move(screenTop + n - 1, Math.max(0, (values[1] || 1) - 1)); break;
          case "A": move(Math.max(screenTop, row - n), column); break;
          case "B": move(Math.min(screenTop + screenHeight - 1, row + n), column); break;
          case "C": case "a": move(row, column + n); break;
          case "D": move(row, column - n); break;
          case "E": move(row + n, 0); break;
          case "F": move(row - n, 0); break;
          case "G": move(row, n - 1); break;
          case "d": move(screenTop + n - 1, column); break;
          case "K": clearLine(values[0] || 0); break;
          case "J": {
            const mode = values[0] || 0;
            if (mode === 2 || mode === 3) {
              seenClear = true;
              for (let r = mode === 3 ? 0 : screenTop; r < lines.length; r++) lines[r] = { cells: [], touched: false };
            } else if (mode === 0) {
              clearLine(0); for (let r = row + 1; r < lines.length; r++) lines[r] = { cells: [], touched: false };
            } else if (mode === 1) {
              clearLine(1); for (let r = screenTop; r < row; r++) lines[r] = { cells: [], touched: false };
            }
            break;
          }
          case "X": {
            const cells = lineAt(row).cells;
            const end = Math.min(cells.length, column + n);
            clearOverlappedWideCell(cells, column);
            if (end > column) clearOverlappedWideCell(cells, end - 1);
            for (let c = column; c < end; c++) cells[c] = " ";
            break;
          }
          case "P": {
            const cells = lineAt(row).cells;
            clearOverlappedWideCell(cells, column);
            if (column + n - 1 >= column && column + n - 1 < cells.length) clearOverlappedWideCell(cells, column + n - 1);
            cells.splice(column, n);
            break;
          }
          case "@": {
            const cells = lineAt(row).cells;
            clearOverlappedWideCell(cells, column);
            cells.splice(column, 0, ...Array<string>(Math.min(n, MAX_COLUMNS - column)).fill(" "));
            cells.length = Math.min(cells.length, MAX_COLUMNS);
            break;
          }
          case "s": savedRow = row; savedColumn = column; break;
          case "u": move(savedRow, savedColumn); break;
        }
      } else if (introducer === "]" || introducer === "P" || introducer === "_" || introducer === "^") {
        // OSC/DCS are non-visible metadata.
        while (i < raw.length) {
          if (raw[i++] === "\x07") break;
          if (raw[i - 1] === "\x1b" && raw[i] === "\\") { i++; break; }
        }
      } else if (introducer === "7") { savedRow = row; savedColumn = column; }
      else if (introducer === "8") move(savedRow, savedColumn);
      continue;
    }
    if (ch === "\r") { column = 0; continue; }
    if (ch === "\n") { nextLine(); continue; }
    if (ch === "\b") { column = Math.max(0, column - 1); continue; }
    if (ch === "\t") { column = Math.min(MAX_COLUMNS - 1, (Math.floor(column / 8) + 1) * 8); continue; }
    if (ch.charCodeAt(0) < 32 || ch === "\x7f") continue;
    const cp = raw.codePointAt(i - 1) ?? 0;
    if (cp > 0xffff) i++;
    put(String.fromCodePoint(cp), charDisplayWidth(cp));
  }
  const rendered = lines
    .map(line => ({ text: line.cells.join("").trimEnd(), touched: line.touched }))
    // Incremental slices often jump directly to an absolute screen row (e.g. CSI 8;1H);
    // skip blank rows that were never written or line-fed when no full clear was seen.
    .filter(line => seenClear || line.touched || line.text.length > 0)
    .map(line => line.text);
  while (rendered.length && rendered[0] === "") rendered.shift();
  while (rendered.length && rendered.at(-1) === "") rendered.pop();
  if (command && command !== "••••••") {
    // ConPTY may redraw a long command across multiple visual rows.
    // Drop only the leading echo when the complete command can be matched.
    const needle = command.replace(/\s+/gu, "");
    for (let start = 0; start < Math.min(10, rendered.length); start++) {
      let joined = "";
      for (let end = start; end < Math.min(start + 10, rendered.length); end++) {
        joined += rendered[end]?.replace(/\s+/gu, "") ?? "";
        if (needle && joined.endsWith(needle)) {
          rendered.splice(0, end + 1);
          // PSReadLine may emit an identical predictive ghost line before redrawing the real command.
          while (rendered.length > 0) {
            if (rendered[0] === "") { rendered.shift(); continue; }
            let dupJoined = "";
            let dupEnd = -1;
            for (let k = 0; k < Math.min(10, rendered.length); k++) {
              dupJoined += rendered[k]?.replace(/\s+/gu, "") ?? "";
              if (dupJoined === needle) { dupEnd = k; break; }
              if (!needle.startsWith(dupJoined)) break;
            }
            if (dupEnd < 0) break;
            rendered.splice(0, dupEnd + 1);
          }
          return rendered.join("\n").trimEnd();
        }
      }
    }
  }
  return rendered.join("\n");
}
