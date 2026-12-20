import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, open, readFile, rm, type FileHandle } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";
import { ConversationDirectories } from "./conversation-directories.js";

export const MAX_TOOL_OUTPUT_SPILL_BYTES = 10 * 1024 * 1024;
export const MAX_READ_OUTPUT_CHARS = 12_000;
export const DEFAULT_READ_LINES = 120;
export const MAX_READ_LINES = 400;
export const DEFAULT_QUERY_MATCHES = 40;
export const MAX_QUERY_MATCHES = 100;
export const MAX_CONTEXT_LINES = 5;
const MAX_METADATA_CACHE_ENTRIES = 512;
const OUTPUT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,96}$/u;

export type StoredToolOutputMeta = {
  outputId: string;
  filePath: string;
  totalBytes: number;
  totalChars: number;
  totalLines: number;
  truncatedAtSpillCap: boolean;
};

export type ToolOutputStreamWriter = {
  readonly outputId: string;
  readonly filePath: string;
  append(chunk: Buffer): void;
  finish(): Promise<{ outputId: string; totalBytes: number; truncatedAtSpillCap: boolean }>;
};

export type ReadToolOutputInput = {
  charOffset?: number;
  conversationId: string;
  outputId: string;
  startLine?: number;
  lineCount?: number;
  tailLines?: number;
  query?: string;
  regex?: boolean;
  caseSensitive?: boolean;
  contextLines?: number;
  maxMatches?: number;
};

export type ReadToolOutputResult = {
  outputId: string;
  mode: "range" | "tail" | "search";
  totalLines: number;
  totalChars: number;
  startLine: number | null;
  endLine: number | null;
  nextStartLine: number | null;
  nextCharOffset?: number | null;
  matchedLineCount?: number;
  truncated: boolean;
  content: string;
};

/** Stores oversized and offloaded tool outputs per conversation for on-demand reads. */
export class ToolOutputStore {
  private readonly metadataCache = new Map<string, StoredToolOutputMeta>();
  private readonly offloadedToolCallIdsByConversation = new Map<string, Set<string>>();

  private readonly activeStreams = new Map<string, Set<ToolOutputStreamWriter>>();
  private readonly deleting = new Set<string>();

  private readonly directories: ConversationDirectories;

  public constructor(directories: string | ConversationDirectories) {
    this.directories = typeof directories === "string" ? new ConversationDirectories(directories) : directories;
  }

  public saveText(input: {
    conversationId: string;
    key: string;
    content: string;
  }): StoredToolOutputMeta {
    const parsedConversationId = z.string().uuid().parse(input.conversationId);
    if (this.deleting.has(parsedConversationId)) throw new Error("Conversation tool output is being deleted.");
    const digest = createHash("sha256").update(input.content, "utf8").digest("hex").slice(0, 12);
    const prefix = sanitizeOutputIdPrefix(input.key);
    const outputId = `${prefix}_${digest}`;
    const cacheKey = `${parsedConversationId}:${outputId}`;
    const cached = this.metadataCache.get(cacheKey);
    if (cached !== undefined && existsSync(cached.filePath)) {
      touchCacheEntry(this.metadataCache, cacheKey, cached);
      return cached;
    }

    const { directoryPath, filePath } = this.resolveOutputFilePath(parsedConversationId, outputId);
    mkdirSync(directoryPath, { recursive: true, mode: 0o700 });

    const rawBuffer = Buffer.from(input.content, "utf8");
    const capped = rawBuffer.length > MAX_TOOL_OUTPUT_SPILL_BYTES;
    const writtenBuffer = capped ? sliceUtf8Cleanly(rawBuffer, MAX_TOOL_OUTPUT_SPILL_BYTES) : rawBuffer;
    const persistedText = capped ? writtenBuffer.toString("utf8") : input.content;

    if (!existsSync(filePath)) {
      writeFileSync(filePath, writtenBuffer, { mode: 0o600 });
    }

    const meta: StoredToolOutputMeta = {
      outputId,
      filePath,
      totalBytes: writtenBuffer.length,
      totalChars: persistedText.length,
      totalLines: countTextLines(persistedText),
      truncatedAtSpillCap: capped,
    };
    setBoundedCacheEntry(this.metadataCache, cacheKey, meta, MAX_METADATA_CACHE_ENTRIES);
    return meta;
  }

  public createStreamWriter(conversationId: string, rawOutputId: string): ToolOutputStreamWriter {
    const parsedConversationId = z.string().uuid().parse(conversationId);
    if (this.deleting.has(parsedConversationId)) throw new Error("Conversation tool output is being deleted.");
    const outputId = sanitizeStreamOutputId(rawOutputId);
    const { directoryPath, filePath } = this.resolveOutputFilePath(parsedConversationId, outputId);
    let handle: FileHandle | null = null;
    let writtenBytes = 0;
    let reservedBytes = 0;
    let truncatedAtSpillCap = false;
    let finishing: ReturnType<ToolOutputStreamWriter["finish"]> | null = null;
    const close = async (): Promise<void> => {
      const current = handle;
      handle = null;
      if (current !== null) await current.close().catch(() => { truncatedAtSpillCap = true; });
    };
    let queue = (async () => {
      try {
        await mkdir(directoryPath, { recursive: true, mode: 0o700 });
        handle = await open(filePath, "w", 0o600);
      } catch { truncatedAtSpillCap = true; }
    })();
    const streams = this.activeStreams.get(parsedConversationId) ?? new Set<ToolOutputStreamWriter>();
    this.activeStreams.set(parsedConversationId, streams);
    const stream: ToolOutputStreamWriter = {
      filePath, outputId,
      append: chunk => {
        if (finishing !== null || chunk.length === 0) return;
        const remaining = MAX_TOOL_OUTPUT_SPILL_BYTES - reservedBytes;
        if (chunk.length > remaining) truncatedAtSpillCap = true;
        if (remaining <= 0) return;
        const accepted = chunk.subarray(0, remaining);
        reservedBytes += accepted.length;
        queue = queue.then(async () => {
          const destination = handle;
          if (destination === null) return;
          try {
            let offset = 0;
            while (offset < accepted.length) {
              const { bytesWritten } = await destination.write(accepted, offset, accepted.length - offset, null);
              if (bytesWritten <= 0) throw new Error("Tool output write did not make progress.");
              offset += bytesWritten;
              writtenBytes += bytesWritten;
            }
          } catch {
            truncatedAtSpillCap = true;
            await close();
          }
        });
      },
      finish: () => finishing ??= queue.then(close).then(() => {
        streams.delete(stream);
        if (streams.size === 0) this.activeStreams.delete(parsedConversationId);
        return { outputId, totalBytes: writtenBytes, truncatedAtSpillCap };
      }),
    };
    streams.add(stream);
    return stream;
  }

  public async readOutput(input: ReadToolOutputInput): Promise<ReadToolOutputResult> {
    const parsedConversationId = z.string().uuid().parse(input.conversationId);
    const outputId = input.outputId.trim();
    if (!OUTPUT_ID_PATTERN.test(outputId)) {
      throw new Error("Invalid tool outputId.");
    }
    const { filePath } = this.resolveOutputFilePath(parsedConversationId, outputId);
    let content: string;
    try {
      content = await readFile(filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error("Tool output file was not found in this conversation.", { cause: error });
      }
      throw error;
    }

    const lines = splitOutputLines(content);
    const totalLines = lines.length;
    const totalChars = content.length;

    if (input.query !== undefined && input.query.length > 0) {
      return readSearchMode({ contentLength: totalChars, input, lines, outputId, totalLines });
    }
    if (input.tailLines !== undefined) {
      return readTailMode({ contentLength: totalChars, input, lines, outputId, totalLines });
    }
    return readRangeMode({ content, contentLength: totalChars, input, lines, outputId, totalLines });
  }

  public markOffloaded(conversationId: string, toolCallIds: readonly string[]): void {
    const parsedConversationId = z.string().uuid().parse(conversationId);
    if (toolCallIds.length === 0) return;
    let set = this.offloadedToolCallIdsByConversation.get(parsedConversationId);
    if (set === undefined) {
      set = new Set<string>();
      this.offloadedToolCallIdsByConversation.set(parsedConversationId, set);
    }
    for (const id of toolCallIds) {
      if (id.length > 0) set.add(id);
    }
  }

  public isOffloaded(conversationId: string, toolCallId: string): boolean {
    return this.offloadedToolCallIdsByConversation.get(conversationId)?.has(toolCallId) ?? false;
  }

  public clearOffloaded(conversationId: string): void {
    this.offloadedToolCallIdsByConversation.delete(conversationId);
  }

  public async deleteConversations(conversationIds: readonly string[]): Promise<void> {
    const rootResolved = path.resolve(this.directories.root);
    for (const conversationId of conversationIds) {
      const parsedConversationId = z.string().uuid().parse(conversationId);
      const directoryPath = path.resolve(this.directories.resolve(parsedConversationId), "tool-outputs");
      if (!directoryPath.startsWith(`${rootResolved}${path.sep}`)) {
        throw new Error("Resolved tool-outputs directory escapes storage root.");
      }
      this.deleting.add(parsedConversationId);
      try {
        await Promise.all([...(this.activeStreams.get(parsedConversationId) ?? [])].map(stream => stream.finish()));
        await rm(directoryPath, { force: true, recursive: true });
      } finally {
        this.deleting.delete(parsedConversationId);
      }
      for (const key of this.metadataCache.keys()) {
        if (key.startsWith(`${parsedConversationId}:`)) this.metadataCache.delete(key);
      }
      this.clearOffloaded(parsedConversationId);
    }
  }

  private resolveOutputFilePath(
    conversationId: string,
    outputId: string,
  ): { directoryPath: string; filePath: string } {
    if (!OUTPUT_ID_PATTERN.test(outputId)) {
      throw new Error("Invalid tool outputId.");
    }
    const directoryPath = path.resolve(this.directories.resolve(conversationId), "tool-outputs");
    const filePath = path.resolve(directoryPath, `${outputId}.log`);
    if (!filePath.startsWith(`${directoryPath}${path.sep}`)) {
      throw new Error("Tool output path escapes conversation directory.");
    }
    return { directoryPath, filePath };
  }
}

const LONG_LINE_EXCERPT_THRESHOLD = 2_000;
const LONG_LINE_EXCERPT_RADIUS = 240;

function extractLongLineMatchExcerpts(
  line: string,
  input: ReadToolOutputInput,
  maxChars: number,
): { text: string; truncated: boolean } {
  const query = input.query ?? "";
  const caseSensitive = input.caseSensitive === true;
  const maxWindows = Math.min(20, Math.max(1, input.maxMatches ?? DEFAULT_QUERY_MATCHES));
  const spans: Array<{ start: number; end: number }> = [];

  if (input.regex === true) {
    const compiled = new RegExp(query, caseSensitive ? "gu" : "giu");
    for (let m = compiled.exec(line); m !== null && spans.length < maxWindows; m = compiled.exec(line)) {
      const len = m[0]?.length ?? 0;
      const start = Math.max(0, m.index - LONG_LINE_EXCERPT_RADIUS);
      const end = Math.min(line.length, m.index + Math.max(1, len) + LONG_LINE_EXCERPT_RADIUS);
      spans.push({ start, end });
      if (len === 0) compiled.lastIndex += 1;
    }
  } else {
    const haystack = caseSensitive ? line : line.toLowerCase();
    const needle = caseSensitive ? query : query.toLowerCase();
    let pos = 0;
    while (spans.length < maxWindows) {
      const idx = haystack.indexOf(needle, pos);
      if (idx < 0) break;
      spans.push({
        start: Math.max(0, idx - LONG_LINE_EXCERPT_RADIUS),
        end: Math.min(line.length, idx + needle.length + LONG_LINE_EXCERPT_RADIUS),
      });
      pos = idx + Math.max(1, needle.length);
    }
  }

  if (spans.length === 0) {
    return { text: line.slice(0, maxChars), truncated: line.length > maxChars };
  }
  const merged: Array<{ start: number; end: number }> = [];
  for (const s of spans) {
    const prev = merged.at(-1);
    if (prev !== undefined && s.start <= prev.end + 16) {
      prev.end = Math.max(prev.end, s.end);
    } else {
      merged.push({ ...s });
    }
  }
  const pieces: string[] = [];
  let used = 0;
  let clipped = false;
  for (const s of merged) {
    const lead = s.start > 0 ? "..." : "";
    const trail = s.end < line.length ? "..." : "";
    const chunk = `${lead}${line.slice(s.start, s.end)}${trail}`;
    const sep = pieces.length === 0 ? "" : " | ";
    if (used + sep.length + chunk.length > maxChars) {
      if (pieces.length === 0) {
        pieces.push(chunk.slice(0, maxChars));
      }
      clipped = true;
      break;
    }
    pieces.push(`${sep}${chunk}`);
    used += sep.length + chunk.length;
  }
  return { text: pieces.join(""), truncated: clipped || spans.length >= maxWindows };
}

function readSearchMode(args: {
  outputId: string;
  lines: readonly string[];
  totalLines: number;
  contentLength: number;
  input: ReadToolOutputInput;
}): ReadToolOutputResult {
  const { outputId, lines, totalLines, contentLength, input } = args;
  const query = input.query ?? "";
  if (totalLines === 0) {
    return {
      outputId, mode: "search", totalLines: 0, totalChars: 0,
      startLine: null, endLine: null, nextStartLine: null, matchedLineCount: 0, truncated: false, content: "",
    };
  }
  const caseSensitive = input.caseSensitive === true;
  let matcher: (line: string) => boolean;
  if (input.regex === true) {
    let compiled: RegExp;
    try {
      compiled = new RegExp(query, caseSensitive ? "u" : "iu");
    } catch (error) {
      throw new Error(`Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    matcher = (line) => compiled.test(line);
  } else {
    const needle = caseSensitive ? query : query.toLowerCase();
    matcher = caseSensitive
      ? (line) => line.includes(needle)
      : (line) => line.toLowerCase().includes(needle);
  }

  const maxMatches = Math.min(MAX_QUERY_MATCHES, Math.max(1, input.maxMatches ?? DEFAULT_QUERY_MATCHES));
  const contextLines = Math.min(MAX_CONTEXT_LINES, Math.max(0, input.contextLines ?? 2));
  const matchedIndices: number[] = [];
  let moreMatchesExist = false;
  for (let index = 0; index < totalLines; index += 1) {
    if (!matcher(lines[index]!)) continue;
    if (matchedIndices.length >= maxMatches) {
      moreMatchesExist = true;
      break;
    }
    matchedIndices.push(index);
  }
  if (matchedIndices.length === 0) {
    return {
      outputId, mode: "search", totalLines, totalChars: contentLength,
      startLine: null, endLine: null, nextStartLine: null, matchedLineCount: 0, truncated: false, content: "",
    };
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const matchIndex of matchedIndices) {
    const start = Math.max(0, matchIndex - contextLines);
    const end = Math.min(totalLines - 1, matchIndex + contextLines);
    const previous = ranges.at(-1);
    if (previous !== undefined && start <= previous.end + 1) {
      previous.end = Math.max(previous.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const matchedSet = new Set(matchedIndices);
  const parts: string[] = [];
  let totalFormattedChars = 0;
  let capHit = false;
  let firstLine: number | null = null;
  let lastLine: number | null = null;

  for (let rangeIndex = 0; rangeIndex < ranges.length && !capHit; rangeIndex += 1) {
    const range = ranges[rangeIndex]!;
    if (rangeIndex > 0) {
      const separator = "\n---\n";
      if (totalFormattedChars + separator.length >= MAX_READ_OUTPUT_CHARS) {
        capHit = true;
        break;
      }
      parts.push(separator);
      totalFormattedChars += separator.length;
    }
    for (let lineIndex = range.start; lineIndex <= range.end; lineIndex += 1) {
      const lineNum = lineIndex + 1;
      const prefix = parts.length === 0 || parts.at(-1) === "\n---\n" ? "" : "\n";
      const rawLine = lines[lineIndex]!;
      let lineText: string;
      let lineClipped = false;
      if (!matchedSet.has(lineIndex) && rawLine.length > 400) {
        lineText = `${rawLine.slice(0, 400)}... [context line clipped: ${rawLine.length} chars]`;
      } else if (matchedSet.has(lineIndex) && rawLine.length > LONG_LINE_EXCERPT_THRESHOLD) {
        const prefixBudget = `L${lineNum}: `.length;
        const excerpts = extractLongLineMatchExcerpts(
          rawLine,
          input,
          Math.max(512, MAX_READ_OUTPUT_CHARS - totalFormattedChars - prefix.length - prefixBudget),
        );
        lineText = excerpts.text;
        lineClipped = excerpts.truncated;
      } else {
        lineText = rawLine;
      }
      const formatted = `${prefix}L${lineNum}: ${lineText}`;
      if (totalFormattedChars === 0 && formatted.length > MAX_READ_OUTPUT_CHARS) {
        parts.push(formatted.slice(0, MAX_READ_OUTPUT_CHARS));
        totalFormattedChars = MAX_READ_OUTPUT_CHARS;
        firstLine = lineNum;
        lastLine = lineNum;
        capHit = true;
        break;
      }
      if (totalFormattedChars + formatted.length > MAX_READ_OUTPUT_CHARS) {
        capHit = true;
        break;
      }
      parts.push(formatted);
      totalFormattedChars += formatted.length;
      firstLine ??= lineNum;
      lastLine = lineNum;
      if (lineClipped) capHit = true;
    }
  }

  return {
    outputId,
    mode: "search",
    totalLines,
    totalChars: contentLength,
    startLine: firstLine,
    endLine: lastLine,
    nextStartLine: lastLine !== null && lastLine < totalLines ? lastLine + 1 : null,
    matchedLineCount: matchedIndices.length,
    truncated: capHit || moreMatchesExist,
    content: parts.join(""),
  };
}

function readTailMode(args: {
  outputId: string;
  lines: readonly string[];
  totalLines: number;
  contentLength: number;
  input: ReadToolOutputInput;
}): ReadToolOutputResult {
  const { outputId, lines, totalLines, contentLength, input } = args;
  if (totalLines === 0) {
    return {
      outputId, mode: "tail", totalLines: 0, totalChars: 0,
      startLine: null, endLine: null, nextStartLine: null, truncated: false, content: "",
    };
  }
  const count = Math.min(MAX_READ_LINES, Math.max(1, input.tailLines ?? DEFAULT_READ_LINES));
  const minIndex = Math.max(0, totalLines - count);
  const reversed: string[] = [];
  let charCount = 0;
  let capHit = false;
  let startLine = totalLines;

  for (let index = totalLines - 1; index >= minIndex; index -= 1) {
    const formatted = `L${index + 1}: ${lines[index]!}`;
    const separatorLength = reversed.length === 0 ? 0 : 1;
    if (charCount === 0 && formatted.length > MAX_READ_OUTPUT_CHARS) {
      reversed.push(formatted.slice(-MAX_READ_OUTPUT_CHARS));
      startLine = index + 1;
      capHit = true;
      break;
    }
    if (charCount + separatorLength + formatted.length > MAX_READ_OUTPUT_CHARS) {
      capHit = true;
      break;
    }
    reversed.push(formatted);
    charCount += separatorLength + formatted.length;
    startLine = index + 1;
  }

  return {
    outputId,
    mode: "tail",
    totalLines,
    totalChars: contentLength,
    startLine,
    endLine: totalLines,
    nextStartLine: null,
    truncated: capHit,
    content: reversed.reverse().join("\n"),
  };
}

function readRangeMode(args: {
  outputId: string;
  content: string;
  lines: readonly string[];
  totalLines: number;
  contentLength: number;
  input: ReadToolOutputInput;
}): ReadToolOutputResult {
  const { outputId, content, lines, totalLines, contentLength, input } = args;
  if (totalLines === 0) {
    return {
      outputId, mode: "range", totalLines: 0, totalChars: 0,
      startLine: null, endLine: null, nextStartLine: null, nextCharOffset: null, truncated: false, content: "",
    };
  }
  if (input.charOffset !== undefined && input.charOffset > 0) {
    const offset = Math.min(input.charOffset, contentLength);
    if (offset >= contentLength) {
      return {
        outputId, mode: "range", totalLines, totalChars: contentLength,
        startLine: null, endLine: null, nextStartLine: null, nextCharOffset: null, truncated: false, content: "",
      };
    }
    const endOffset = Math.min(contentLength, offset + MAX_READ_OUTPUT_CHARS);
    return {
      outputId,
      mode: "range",
      totalLines,
      totalChars: contentLength,
      startLine: 1,
      endLine: totalLines,
      nextStartLine: null,
      nextCharOffset: endOffset < contentLength ? endOffset : null,
      truncated: endOffset < contentLength,
      content: content.slice(offset, endOffset),
    };
  }
  const startLine = Math.max(1, input.startLine ?? 1);
  if (startLine > totalLines) {
    return {
      outputId, mode: "range", totalLines, totalChars: contentLength,
      startLine: null, endLine: null, nextStartLine: null, nextCharOffset: null, truncated: false, content: "",
    };
  }
  const count = Math.min(MAX_READ_LINES, Math.max(1, input.lineCount ?? DEFAULT_READ_LINES));
  const startIndex = startLine - 1;
  const maxEndIndex = Math.min(totalLines - 1, startIndex + count - 1);
  const selected: string[] = [];
  let charCount = 0;
  let capHit = false;
  let singleLineSliceLength = 0;
  let endLine = startLine;

  for (let index = startIndex; index <= maxEndIndex; index += 1) {
    const prefix = `L${index + 1}: `;
    const formatted = `${prefix}${lines[index]!}`;
    const separatorLength = selected.length === 0 ? 0 : 1;
    if (charCount === 0 && formatted.length > MAX_READ_OUTPUT_CHARS) {
      const sliced = formatted.slice(0, MAX_READ_OUTPUT_CHARS);
      selected.push(sliced);
      singleLineSliceLength = Math.max(0, sliced.length - prefix.length);
      endLine = index + 1;
      capHit = true;
      break;
    }
    if (charCount + separatorLength + formatted.length > MAX_READ_OUTPUT_CHARS) {
      capHit = true;
      break;
    }
    selected.push(formatted);
    charCount += separatorLength + formatted.length;
    endLine = index + 1;
  }

  return {
    outputId,
    mode: "range",
    totalLines,
    totalChars: contentLength,
    startLine,
    endLine,
    nextStartLine: endLine < totalLines ? endLine + 1 : null,
    nextCharOffset: totalLines === 1 && capHit && singleLineSliceLength > 0 && singleLineSliceLength < contentLength
      ? singleLineSliceLength
      : null,
    truncated: capHit,
    content: selected.join("\n"),
  };
}

function sanitizeOutputIdPrefix(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, 40) || "tool";
}

function sanitizeStreamOutputId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, 96);
  return cleaned.length > 0 ? cleaned : "cmd_output";
}

function countTextLines(content: string): number {
  if (content.length === 0) return 0;
  let lines = 1;
  for (let index = 0; index < content.length - 1; index += 1) {
    if (content.charCodeAt(index) === 10) lines += 1;
  }
  return lines;
}

function splitOutputLines(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.split(/\r?\n/u);
  if (content.endsWith("\n")) lines.pop();
  return lines;
}

function sliceUtf8Cleanly(buffer: Buffer, maxBytes: number): Buffer {
  if (buffer.length <= maxBytes) return buffer;
  let end = maxBytes;
  let walk = end - 1;
  while (walk >= 0 && (buffer[walk]! & 0b1100_0000) === 0b1000_0000 && end - walk < 4) {
    walk -= 1;
  }
  if (walk >= 0) {
    const lead = buffer[walk]!;
    const sequenceLength =
      (lead & 0b1000_0000) === 0 ? 1
      : (lead & 0b1110_0000) === 0b1100_0000 ? 2
      : (lead & 0b1111_0000) === 0b1110_0000 ? 3
      : (lead & 0b1111_1000) === 0b1111_0000 ? 4
      : 1;
    if (walk + sequenceLength > end) {
      end = walk;
    }
  }
  return buffer.subarray(0, end);
}

function touchCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.delete(key);
  cache.set(key, value);
}

function setBoundedCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
  touchCacheEntry(cache, key, value);
  while (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) return;
    cache.delete(oldest);
  }
}
