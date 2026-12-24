import { ToolArgumentsError } from "@agent/core";

export function editProblem(path: (string | number)[], message: string): ToolArgumentsError {
  return new ToolArgumentsError(message, [{ code: "custom", path, message }]);
}

export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let pos = text.indexOf("\n"); pos >= 0 && pos < offset; pos = text.indexOf("\n", pos + 1)) line++;
  return line;
}

// Candidate locations are only for diagnosis. No source text is echoed and
// none of these offsets can be used as an edit without a fresh exact match.
export function mismatchHint(content: string, before: string, wholeLines = false): string {
  const text = content.replaceAll("\r\n", "\n");
  const expected = before.replaceAll("\r\n", "\n");
  if (expected.length < 8) return "";
  const width = Math.min(32, Math.floor(expected.length / 2));
  let candidate: number | undefined;
  for (const offset of [0, expected.length - width]) {
    const anchor = expected.slice(offset, offset + width);
    if (anchor.trim().length < 4) continue;
    const at = text.indexOf(anchor);
    if (at < 0 || at !== text.lastIndexOf(anchor)) continue;
    const start = at - offset;
    if (start < 0 || (wholeLines && start > 0 && text[start - 1] !== "\n")) continue;
    if (candidate !== undefined && candidate !== start) return "";
    candidate = start;
  }
  if (candidate === undefined) return "";
  let i = 0;
  while (i < expected.length && text[candidate + i] === expected[i]) i++;
  const point = candidate + i;
  const line = lineAt(text, point);
  const column = point === 0 ? 1 : point - text.lastIndexOf("\n", point - 1);
  return `疑似第 ${line} 行第 ${column} 列，建议用 read_file(startLine=${line}, lineCount=1) 核对。`;
}

export function matchLocations(content: string, match: string, baseLine = 1): string {
  const positions: string[] = [];
  for (let pos = content.indexOf(match); pos !== -1 && positions.length < 4; pos = content.indexOf(match, pos + match.length)) {
    positions.push(`${baseLine - 1 + lineAt(content, pos)}:${pos === 0 ? 1 : pos - content.lastIndexOf("\n", pos - 1)}`);
  }
  return positions.length ? `匹配位置（行:列）${positions.join("、")}。` : "";
}
