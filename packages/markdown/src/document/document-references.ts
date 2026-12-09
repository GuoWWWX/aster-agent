import { documentLinkFragment, nextMarkdownHeadingAnchor, parseLineRangeFragment } from "./document-links.js";
import { parseMarkdownOutline } from "./document-outline.js";

export type ReferenceRange = {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
  title: string;
  kind: "file" | "heading" | "paragraph" | "lines";
};

export type ReferenceDocument = {
  path: string;
  absolutePath?: string;
  content: string;
  eol?: "lf" | "crlf";
  hasBom?: boolean;
  modifiedMs?: number;
};

export type ReferencePreview = ReferenceDocument & {
  range: ReferenceRange;
};

type SourceLineInfo = {
  from: number;
  to: number;
  text: string;
  code: boolean;
};

function createReferenceId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (typeof randomUuid === "string" && randomUuid.length > 0) {
    return `ref-${randomUuid}`;
  }
  return `ref-${Math.random().toString(36).slice(2, 10)}`;
}

function sourceLines(source: string): SourceLineInfo[] {
  let from = 0;
  let fence = "";
  return source.split("\n").map((raw) => {
    const text = raw.replace(/\r$/, "");
    const mark = /^\s*(?:>\s*)*(`{3,}|~{3,})/u.exec(text)?.[1];
    const code = Boolean(fence || mark);
    if (mark && !fence) fence = mark;
    else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = "";
    const line: SourceLineInfo = { from, to: from + text.length, text, code };
    from += raw.length + 1;
    return line;
  });
}

/** Only our anchors and explicit paragraph IDs are hidden; fenced code is untouched. */
export function referenceMetadata(source: string): Array<{ from: number; to: number }> {
  return sourceLines(source).flatMap((line) => {
    if (line.code) return [];
    const ranges = [...line.text.matchAll(/<!--md-king:range [a-zA-Z0-9-]+:(?:start|end)-->/gu)]
      .filter((match): match is RegExpExecArray & { index: number } => match.index !== undefined)
      .map((match) => ({ from: line.from + match.index, to: line.from + match.index + match[0].length }));
    const block = /(?:^|[ \t])\^[a-zA-Z0-9-]+[ \t]*$/u.exec(line.text);
    if (block?.index !== undefined) ranges.push({ from: line.from + block.index, to: line.to });
    return ranges;
  });
}

export function stripReferenceMetadata(source: string): string {
  let output = source;
  for (const range of referenceMetadata(source).reverse()) {
    output = output.slice(0, range.from) + output.slice(range.to);
  }
  return output;
}

/** 格式化紧凑行号徽标，例如 `#L12` 或 `#L12-20`。 */
export function formatReferenceLineBadge(range: Pick<ReferenceRange, "startLine" | "endLine">): string {
  return range.startLine === range.endLine
    ? `#L${range.startLine}`
    : `#L${range.startLine}-${range.endLine}`;
}

/** 格式化中文行范围描述，例如 `第 12 行` 或 `第 12–20 行`。 */
export function referenceLineLabel(range: Pick<ReferenceRange, "startLine" | "endLine">): string {
  return range.startLine === range.endLine
    ? `第 ${range.startLine} 行`
    : `第 ${range.startLine}–${range.endLine} 行`;
}

function paragraphText(text: string): string {
  return text.replace(/^\s*(?:>\s*)+/u, "");
}

export function resolveDocumentReference(source: string, target: string): ReferenceRange | undefined {
  const lines = sourceLines(source);
  if (lines.length === 0) return undefined;
  const make = (
    first: number,
    last: number,
    kind: ReferenceRange["kind"],
    title: string,
    from = lines[first]?.from,
    to = lines[last]?.to,
  ): ReferenceRange | undefined => {
    if (from === undefined || to === undefined || to < from) return undefined;
    return { from, to, startLine: first + 1, endLine: last + 1, kind, title };
  };

  const raw = documentLinkFragment(target);
  if (raw === undefined) return make(0, lines.length - 1, "file", "全文");

  let fragment: string;
  try {
    fragment = decodeURIComponent(raw.slice(1));
  } catch {
    return undefined;
  }

  const numbered = parseLineRangeFragment(fragment);
  if (numbered !== null) {
    const first = numbered.startLine - 1;
    if (first < 0 || first >= lines.length) return undefined;
    const last = Math.min(numbered.endLine - 1, lines.length - 1);
    if (last < first) return undefined;
    return make(first, last, "lines", "行范围");
  }

  if (fragment.startsWith("^")) {
    const id = fragment.slice(1);
    if (!/^[a-zA-Z0-9-]+$/u.test(id)) return undefined;
    const start = `<!--md-king:range ${id}:start-->`;
    const end = `<!--md-king:range ${id}:end-->`;
    const starts = lines.flatMap((line, index) => (
      line.code
        ? []
        : [...line.text.matchAll(new RegExp(start, "gu"))]
            .filter((match): match is RegExpExecArray & { index: number } => match.index !== undefined)
            .map((match) => ({ index, position: line.from + match.index }))
    ));
    const ends = lines.flatMap((line, index) => (
      line.code
        ? []
        : [...line.text.matchAll(new RegExp(end, "gu"))]
            .filter((match): match is RegExpExecArray & { index: number } => match.index !== undefined)
            .map((match) => ({ index, position: line.from + match.index }))
    ));
    if (starts.length > 0 || ends.length > 0) {
      const startHit = starts[0];
      const endHit = ends[0];
      if (
        starts.length !== 1
        || ends.length !== 1
        || startHit === undefined
        || endHit === undefined
        || startHit.position + start.length > endHit.position
      ) {
        return undefined;
      }
      const startLine = lines[startHit.index];
      if (startLine === undefined) return undefined;
      const from = startLine.from;
      const to = startHit.index === endHit.index ? startHit.position : endHit.position;
      if (!stripReferenceMetadata(source.slice(from, to)).trim()) return undefined;
      return make(startHit.index, endHit.index, "lines", "行范围", from, to);
    }

    const blockPattern = new RegExp(`(?:^|[ \\t])\\^${id}[ \\t]*$`, "u");
    const matches = lines
      .map((line, index) => (!line.code && blockPattern.test(line.text) ? index : -1))
      .filter((index) => index >= 0);
    if (matches.length !== 1) return undefined;

    let last = matches[0]!;
    const lastLine = lines[last];
    if (lastLine === undefined) return undefined;
    const marker = blockPattern.exec(lastLine.text);
    if (marker?.index === undefined) return undefined;

    let to = lastLine.from + marker.index;
    if (!paragraphText(lastLine.text.slice(0, marker.index)).trim()) {
      if (last === 0) return undefined;
      while (last > 0) {
        last -= 1;
        const candidate = lines[last];
        if (candidate !== undefined && paragraphText(candidate.text).trim()) break;
      }
      const resolvedLast = lines[last];
      if (resolvedLast === undefined || !paragraphText(resolvedLast.text).trim() || resolvedLast.code) {
        return undefined;
      }
      to = resolvedLast.to;
    }

    let first = last;
    const beginsBlock = (text: string): boolean => /^\s*(?:#{1,6}\s|[-+*]\s|\d+[.)]\s)/u.test(text);
    while (first > 0) {
      const prevLine = lines[first - 1];
      const currentLine = lines[first];
      if (
        prevLine === undefined
        || currentLine === undefined
        || !paragraphText(prevLine.text).trim()
        || prevLine.code
        || /^\s*#{1,6}\s/u.test(paragraphText(prevLine.text))
        || beginsBlock(paragraphText(currentLine.text))
      ) {
        break;
      }
      first -= 1;
    }
    const firstLine = lines[first];
    if (firstLine === undefined) return undefined;
    return make(first, last, "paragraph", "段落", firstLine.from, to);
  }

  const headings = parseMarkdownOutline(stripReferenceMetadata(source));
  const counts = new Map<string, number>();
  const index = headings.findIndex((heading) => (
    nextMarkdownHeadingAnchor(heading.text, counts) === fragment
    || heading.text.normalize("NFKC") === fragment.normalize("NFKC")
  ));
  const heading = index < 0 ? undefined : headings[index];
  if (heading === undefined) return undefined;

  let last = lines.length - 1;
  for (const next of headings.slice(index + 1)) {
    if (next.level <= heading.level) {
      last = next.line - 2;
      break;
    }
  }
  while (last > heading.line - 1) {
    const line = lines[last];
    if (line !== undefined && line.text.trim()) break;
    last -= 1;
  }
  return make(heading.line - 1, last, "heading", heading.text);
}

export function referencePathCandidates(
  target: string,
  currentPath?: string,
  options?: { allowAnyExtension?: boolean },
): string[] {
  let path: string;
  try {
    path = decodeURIComponent((target.split("#", 1)[0] ?? "").split("?", 1)[0] ?? "");
  } catch {
    return [];
  }
  if (!path || /^(?:[a-z]+:|[a-z]:[\\/]|\\\\)/iu.test(path)) return [];

  const normalize = (value: string): string | undefined => {
    const parts: string[] = [];
    for (const part of value.replace(/\\/gu, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (parts.length === 0) return undefined;
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return parts.join("/") || undefined;
  };

  const parent = currentPath
    ? currentPath.replace(/\\/gu, "/").split("/").slice(0, -1).join("/")
    : "";
  const relative = currentPath !== undefined
    ? normalize(path.startsWith("/") ? path : parent ? `${parent}/${path}` : path)
    : undefined;
  const root = !path.startsWith(".") ? normalize(path) : currentPath === undefined ? normalize(path) : undefined;
  const allowAnyExtension = options?.allowAnyExtension === true;

  return [...new Set(
    [relative, root]
      .filter((candidate): candidate is string => Boolean(candidate))
      .flatMap((candidate) => {
        if (/\.(?:md|markdown|txt)$/iu.test(candidate)) return [candidate];
        if (/\.[^/]+$/u.test(candidate)) return allowAnyExtension ? [candidate] : [];
        return [candidate, `${candidate}.md`, `${candidate}.markdown`, `${candidate}.txt`];
      }),
  )];
}

export function createDocumentReference(
  source: string,
  from: number,
  to: number,
  kind: "heading" | "paragraph" | "lines",
  path?: string,
  id = createReferenceId(),
): { reference: string; changes: Array<{ from: number; to: number; insert: string }> } {
  const lines = sourceLines(source);
  const lineAt = (position: number): number => {
    let index = 0;
    for (let current = 0; current < lines.length; current += 1) {
      const line = lines[current];
      if (line === undefined || line.from > position) break;
      index = current;
    }
    return index;
  };

  let first = lineAt(from);
  let last = lineAt(to > from ? to - 1 : to);
  const file = path ? `/${path.replace(/\\/gu, "/").replace(/^\/+/u, "")}` : "";

  if (kind === "heading") {
    const headings = parseMarkdownOutline(source);
    const eligible = headings.filter((heading) => heading.line <= first + 1);
    const heading = eligible[eligible.length - 1];
    if (heading === undefined) throw new Error("当前位置之前没有章节标题");
    const counts = new Map<string, number>();
    let anchor = "";
    for (const entry of headings) {
      anchor = nextMarkdownHeadingAnchor(entry.text, counts);
      if (entry === heading) break;
    }
    return { reference: `[[${file}#${anchor}|${heading.text.replace(/\|/gu, "")}]]`, changes: [] };
  }

  const firstLine = lines[first];
  const lastLine = lines[last];
  if (firstLine === undefined || lastLine === undefined) {
    throw new Error("请先选中有效内容");
  }

  if (
    lines.slice(first, last + 1).some((line) => line.code)
    || [firstLine, lastLine].some((line) => /^\s*(?:\||!\[|\$\$|---\s*$|===\s*$)/u.test(line.text))
  ) {
    return {
      reference: `[[${file}#L${first + 1}${last > first ? `-L${last + 1}` : ""}|${referenceLineLabel({ startLine: first + 1, endLine: last + 1 })}]]`,
      changes: [],
    };
  }

  if (kind === "paragraph") {
    while (first > 0) {
      const prevLine = lines[first - 1];
      const curLine = lines[first];
      if (
        prevLine === undefined
        || curLine === undefined
        || !paragraphText(prevLine.text).trim()
        || prevLine.code
        || /^\s*#{1,6}\s/u.test(paragraphText(prevLine.text))
        || /^\s*(?:#{1,6}|[-+*]|\d+[.)])\s/u.test(paragraphText(curLine.text))
      ) {
        break;
      }
      first -= 1;
    }
    while (last + 1 < lines.length) {
      const nextLine = lines[last + 1];
      if (
        nextLine === undefined
        || !paragraphText(nextLine.text).trim()
        || nextLine.code
        || /^\s*(?:#{1,6}|[-+*]|\d+[.)])\s/u.test(paragraphText(nextLine.text))
      ) {
        break;
      }
      last += 1;
    }
    const resolvedFirst = lines[first];
    const resolvedLast = lines[last];
    if (
      resolvedFirst === undefined
      || resolvedLast === undefined
      || !source.slice(resolvedFirst.from, resolvedLast.to).trim()
    ) {
      throw new Error("请先选中需要引用的段落");
    }
    const existing = /[ \t]\^([a-zA-Z0-9-]+)[ \t]*$/u.exec(resolvedLast.text)?.[1];
    const blockId = existing ?? id;
    return {
      reference: `[[${file}#^${blockId}|段落引用]]`,
      changes: existing ? [] : [{ from: resolvedLast.to, to: resolvedLast.to, insert: ` ^${blockId}` }],
    };
  }

  return {
    reference: `[[${file}#^${id}|@line]]`,
    changes: [
      { from: firstLine.to, to: firstLine.to, insert: `<!--md-king:range ${id}:start-->` },
      { from: lastLine.to, to: lastLine.to, insert: `<!--md-king:range ${id}:end-->` },
    ],
  };
}
