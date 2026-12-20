import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { highlightCode, languageFromPath } from "../markdown/code-highlighter.js";
import { requestDiffHighlights } from "../markdown/markdown-render-queue.js";
import "./diff-view.css";

export type DiffLineKind = "addition" | "collapsed" | "deletion" | "context";

export type DiffPresentation = {
  additions: number;
  deletions: number;
  lines: Array<{
    content: string;
    kind: DiffLineKind;
    lineNumber: number | null;
    omittedLines?: number;
  }>;
  path: string;
};

const CHUNK_SIZE = 32;

export function DiffView({
  fillHeight = false,
  onExpandContext,
  presentation,
}: {
  fillHeight?: boolean;
  onExpandContext?: () => void;
  presentation: DiffPresentation;
}): ReactElement {
  const language = languageFromPath(presentation.path);
  const chunks = useMemo(() => {
    const result = [];
    for (let i = 0; i < presentation.lines.length; i += CHUNK_SIZE) result.push(presentation.lines.slice(i, i + CHUNK_SIZE));
    return result;
  }, [presentation.lines]);

  return (
    <pre className="tool-diff-view" data-full-height={fillHeight ? "true" : undefined}>
      <code className="hljs">
        {chunks.length === 0 ? (
          <span className="tool-diff-view__empty">文件不包含可显示的文本内容。</span>
        ) : chunks.map((lines, index) => (
          <DiffChunk key={index} lines={lines} language={language} first={index === 0}
            observe={chunks.length > 2} onExpandContext={onExpandContext} />
        ))}
      </code>
    </pre>
  );
}

type ChunkProps = {
  lines: DiffPresentation["lines"];
  language: string;
  first: boolean;
  observe: boolean;
  onExpandContext: (() => void) | undefined;
};

// Keep plain text searchable and selectable outside the viewport. Only visible
// chunks need per-line DOM, line numbers and highlighted syntax tokens.
const DiffChunk = memo(function DiffChunk({ lines, language, first, observe, onExpandContext }: ChunkProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(first);
  const [result, setResult] = useState<{ lines: ChunkProps["lines"]; language: string; html: string[] }>();
  const track = observe && typeof IntersectionObserver !== "undefined";
  const active = !track || visible;
  useEffect(() => {
    if (!track || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (entry) setVisible(entry.isIntersecting);
    }, { rootMargin: "240px 0px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [track]);
  const synchronous = typeof Worker === "undefined";
  const immediate = useMemo(() => active && synchronous
    ? lines.map(line => line.kind === "collapsed" ? "" : highlightCode(line.content || " ", language))
    : null, [active, language, lines, synchronous]);
  const highlightedLines = result?.lines === lines && result.language === language ? result.html : immediate;
  useEffect(() => {
    if (!active || highlightedLines) return;
    const input = lines.map(line => line.content);
    return requestDiffHighlights(language, input, html => {
      setResult({ lines, language, html: html ?? input.map(line => highlightCode(line || " ", language)) });
    });
  }, [active, highlightedLines, language, lines]);
  if (!active) {
    const gaps = lines.filter(line => line.kind === "collapsed").length;
    return <span ref={ref} className="tool-diff-view__plain" style={{ minHeight: "calc(" + lines.length * 1.5 + "em + " + gaps * 8 + "px)" }}>
      {lines.map(line => line.content || " ").join("\n")}
    </span>;
  }
  return <span ref={ref} className="tool-diff-view__chunk">
    {lines.map((line, index) => (
      <span key={index} className="tool-diff-view__line" data-kind={line.kind}>
        <span className="tool-diff-view__line-number">{line.lineNumber ?? ""}</span>
        {line.kind === "collapsed" ? (
          <button
            className="tool-diff-view__collapsed-context"
            disabled={onExpandContext === undefined}
            type="button"
            onClick={onExpandContext}
          >
            {onExpandContext === undefined
              ? `已省略 ${line.omittedLines ?? 0} 行未修改内容`
              : `已省略 ${line.omittedLines ?? 0} 行未修改内容，展开查看更多上下文`}
          </button>
        ) : (
          highlightedLines === null
            ? <span className="tool-diff-view__line-content">{line.content || " "}</span>
            : <span className="tool-diff-view__line-content" dangerouslySetInnerHTML={{ __html: highlightedLines[index] ?? " " }} />
        )}
      </span>
    ))}
  </span>;
});

export function createDiffPresentation(diff: string): DiffPresentation {
  const sourceLines = diff.split(/\r?\n/u);
  if (sourceLines.at(-1) === "") sourceLines.pop();

  const headerPath = sourceLines.find((line) => line.startsWith("+++ "))?.slice(4).split("\t")[0];
  const fallbackPath = sourceLines.find((line) => line.startsWith("--- "))?.slice(4).split("\t")[0];
  const rawPath = (headerPath !== undefined && headerPath !== "/dev/null"
    ? headerPath
    : fallbackPath !== undefined && fallbackPath !== "/dev/null"
      ? fallbackPath
      : undefined) ?? "文件变更";
  const path = rawPath.replace(/^[ab]\//u, "");
  const lines: DiffPresentation["lines"] = [];
  let additions = 0;
  let deletions = 0;
  let oldLineNumber = 0;
  let newLineNumber = 0;

  for (const sourceLine of sourceLines) {
    const hunk = sourceLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u);
    if (hunk !== null) {
      const nextOldLineNumber = Number(hunk[1]);
      const nextNewLineNumber = Number(hunk[2]);
      const omittedLines = Math.max(
        nextOldLineNumber - oldLineNumber,
        nextNewLineNumber - newLineNumber,
      );
      if (lines.length > 0 && omittedLines > 0) {
        lines.push({
          content: "",
          kind: "collapsed",
          lineNumber: null,
          omittedLines,
        });
      }
      oldLineNumber = nextOldLineNumber;
      newLineNumber = nextNewLineNumber;
      continue;
    }
    if (isPatchMetadataLine(sourceLine)) {
      continue;
    }

    if (sourceLine.startsWith("+")) {
      additions += 1;
      lines.push({
        content: sourceLine.slice(1),
        kind: "addition",
        lineNumber: newLineNumber === 0 ? null : newLineNumber,
      });
      newLineNumber += 1;
      continue;
    }
    if (sourceLine.startsWith("-")) {
      deletions += 1;
      lines.push({
        content: sourceLine.slice(1),
        kind: "deletion",
        lineNumber: oldLineNumber === 0 ? null : oldLineNumber,
      });
      oldLineNumber += 1;
      continue;
    }

    if (sourceLine.length === 0 && oldLineNumber === 0 && newLineNumber === 0) continue;
    lines.push({
      content: sourceLine.startsWith(" ") ? sourceLine.slice(1) : sourceLine,
      kind: "context",
      lineNumber: newLineNumber === 0 ? null : newLineNumber,
    });
    oldLineNumber += 1;
    newLineNumber += 1;
  }

  return { additions, deletions, lines, path };
}

function isPatchMetadataLine(line: string): boolean {
  return (
    line.startsWith("diff --git") ||
    line.startsWith("index ") ||
    line.startsWith("Index:") ||
    line.startsWith("===") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ") ||
    line.startsWith("\\ No newline") ||
    /^(?:new|deleted|old) file mode \d+$/u.test(line) ||
    /^(?:new|old) mode \d+$/u.test(line) ||
    /^(?:dis)?similarity index \d+%$/u.test(line) ||
    /^(?:rename|copy) (?:from|to) /u.test(line) ||
    line === "GIT binary patch" ||
    line.startsWith("Binary files ")
  );
}
