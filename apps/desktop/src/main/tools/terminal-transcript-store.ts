import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { appendFile, mkdir, open, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  conversationTerminalSchema,
  type ConversationTerminal,
  type TerminalSessionOutput,
} from "@agent/protocol";
import { ConversationDirectories } from "../storage/conversation-directories.js";

const uuidSchema = z.string().uuid();
const TERMINAL_LOGS_DIR_NAME = "terminal-logs";
const INDEX_FILE_NAME = "index.json";
export const MAX_TERMINAL_LOG_BYTES = 10 * 1024 * 1024;
// Trim below the cap so later output appends instead of rewriting the whole log.
const TRIMMED_TERMINAL_LOG_BYTES = 8 * 1024 * 1024;
const MAX_PERSISTED_TERMINALS_PER_CONVERSATION = 50;

const indexSchema = z.array(conversationTerminalSchema);

type PendingWriteState = {
  fileBytes: number;
  initialized: boolean;
  queue: Promise<void>;
};

/** Persists raw UTF-8/ANSI PTY session output and metadata under each conversation directory. */
export class TerminalTranscriptStore {
  private readonly directories: ConversationDirectories;
  private readonly writeStates = new Map<string, PendingWriteState>();

  public constructor(directories: string | ConversationDirectories) {
    this.directories = typeof directories === "string"
      ? new ConversationDirectories(directories)
      : directories;
  }

  public getDirectoryPath(conversationId: string): string {
    const validConversationId = uuidSchema.parse(conversationId);
    return path.join(this.directories.resolve(validConversationId), TERMINAL_LOGS_DIR_NAME);
  }

  public getLogFilePath(conversationId: string, terminalId: string): string {
    const validTerminalId = uuidSchema.parse(terminalId);
    return path.join(this.getDirectoryPath(conversationId), `${validTerminalId}.log`);
  }

  public append(conversationId: string, terminalId: string, chunk: string): void {
    if (chunk.length === 0) return;
    const validConversationId = uuidSchema.parse(conversationId);
    const validTerminalId = uuidSchema.parse(terminalId);
    const key = `${validConversationId}:${validTerminalId}`;
    let state = this.writeStates.get(key);
    if (state === undefined) {
      state = {
        fileBytes: 0,
        initialized: false,
        queue: Promise.resolve(),
      };
      this.writeStates.set(key, state);
    }
    const buffer = Buffer.from(chunk, "utf8");
    const logDir = this.getDirectoryPath(validConversationId);
    const logFile = path.join(logDir, `${validTerminalId}.log`);
    state.queue = state.queue.then(async () => {
      try {
        if (!state.initialized) {
          await mkdir(logDir, { recursive: true, mode: 0o700 });
          const existingSize = await stat(logFile).then((info) => info.size).catch(() => 0);
          state.fileBytes = existingSize;
          state.initialized = true;
        }
        if (buffer.length === 0) return;
        if (state.fileBytes + buffer.length <= MAX_TERMINAL_LOG_BYTES) {
          await appendFile(logFile, buffer, { mode: 0o600 });
          state.fileBytes += buffer.length;
          return;
        }
        const retained = await retainLogTail(logFile, state.fileBytes, buffer);
        await replaceLogFile(logFile, retained);
        state.fileBytes = retained.length;
      } catch {
        // Keep PTY execution resilient if disk persistence temporarily fails.
      }
    });
  }

  public async flush(conversationId?: string, terminalId?: string): Promise<void> {
    if (conversationId !== undefined && terminalId !== undefined) {
      const state = this.writeStates.get(`${conversationId}:${terminalId}`);
      if (state !== undefined) await state.queue;
      return;
    }
    await Promise.all([...this.writeStates.values()].map((state) => state.queue));
  }

  public saveRecord(terminal: ConversationTerminal): void {
    const validated = conversationTerminalSchema.parse(terminal);
    const logDir = this.getDirectoryPath(validated.conversationId);
    try {
      mkdirSync(logDir, { recursive: true, mode: 0o700 });
      const existing = this.listRecords(validated.conversationId)
        .filter((entry) => entry.terminalId !== validated.terminalId);
      const next = [validated, ...existing]
        .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
      const kept = next.slice(0, MAX_PERSISTED_TERMINALS_PER_CONVERSATION);
      const pruned = next.slice(MAX_PERSISTED_TERMINALS_PER_CONVERSATION);
      const indexPath = path.join(logDir, INDEX_FILE_NAME);
      const tmpPath = path.join(logDir, `.${INDEX_FILE_NAME}.${process.pid}.${Date.now()}.tmp`);
      writeFileSync(tmpPath, JSON.stringify(kept, null, 2), { encoding: "utf8", mode: 0o600 });
      renameSync(tmpPath, indexPath);
      for (const removed of pruned) {
        this.writeStates.delete(`${removed.conversationId}:${removed.terminalId}`);
        rmSync(path.join(logDir, `${removed.terminalId}.log`), { force: true });
      }
    } catch {
      // Metadata persistence failures must never break live terminal sessions.
    }
  }

  public listRecords(conversationId: string): ConversationTerminal[] {
    const validConversationId = uuidSchema.parse(conversationId);
    const indexPath = path.join(this.getDirectoryPath(validConversationId), INDEX_FILE_NAME);
    if (!existsSync(indexPath)) return [];
    try {
      const raw = JSON.parse(readFileSync(indexPath, "utf8")) as unknown;
      const parsed = indexSchema.safeParse(raw);
      return parsed.success ? parsed.data : [];
    } catch {
      return [];
    }
  }

  public hasLog(conversationId: string, terminalId: string): boolean {
    try {
      return existsSync(this.getLogFilePath(conversationId, terminalId));
    } catch {
      return false;
    }
  }

  public async byteLength(conversationId: string, terminalId: string): Promise<number | undefined> {
    const key = `${conversationId}:${terminalId}`;
    const state = this.writeStates.get(key);
    if (state !== undefined) await state.queue;
    const logFile = this.getLogFilePath(conversationId, terminalId);
    try {
      return (await stat(logFile)).size;
    } catch {
      return undefined;
    }
  }

  public async readRangeAsync(
    conversationId: string,
    terminalId: string,
    afterCursor: number,
    maxChars: number,
  ): Promise<TerminalSessionOutput | undefined> {
    const key = `${conversationId}:${terminalId}`;
    const state = this.writeStates.get(key);
    if (state !== undefined) await state.queue;
    const logFile = this.getLogFilePath(conversationId, terminalId);
    let size: number;
    try {
      size = (await stat(logFile)).size;
    } catch {
      return undefined;
    }
    const start = Math.min(size, Math.max(0, afterCursor));
    if (start >= size || maxChars <= 0) {
      return { data: "", nextCursor: start, truncated: false };
    }
    let page = await readUtf8Page(logFile, start, Math.min(maxChars, size - start));
    // A page smaller than one character would never advance.
    if (page.end === 0) page = await readUtf8Page(logFile, start, Math.min(4, size - start));
    const nextCursor = start + page.end;
    return {
      data: page.data,
      nextCursor,
      truncated: nextCursor < size,
    };
  }
}

async function retainLogTail(logFile: string, fileBytes: number, incoming: Buffer): Promise<Buffer> {
  const incomingTail = sliceUtf8Suffix(incoming, TRIMMED_TERMINAL_LOG_BYTES);
  const prefixBudget = TRIMMED_TERMINAL_LOG_BYTES - incomingTail.length;
  const prefixStart = Math.max(0, fileBytes - prefixBudget);
  const prefix = prefixBudget > 0 && fileBytes > prefixStart
    ? await readFileRange(logFile, prefixStart, fileBytes - prefixStart)
    : Buffer.alloc(0);
  const retained = Buffer.concat([alignRetainedStart(prefix), incomingTail]);
  return retained;
}

async function replaceLogFile(logFile: string, data: Buffer): Promise<void> {
  const tmpPath = `${logFile}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, data, { mode: 0o600 });
  await rename(tmpPath, logFile);
}

async function readFileRange(logFile: string, start: number, length: number): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0);
  const handle = await open(logFile, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function alignRetainedStart(buffer: Buffer): Buffer {
  let start = 0;
  while (start < buffer.length && (buffer[start]! & 0b1100_0000) === 0b1000_0000) start += 1;
  const residue = buffer.subarray(start, Math.min(buffer.length, start + 8)).toString("latin1");
  const partialCsi = /^[\d;?][\d;?]*[A-Za-z]/u.exec(residue);
  if (partialCsi !== null) start += partialCsi[0].length;
  while (start < buffer.length && (buffer[start]! & 0b1100_0000) === 0b1000_0000) start += 1;
  return buffer.subarray(start);
}

function sliceUtf8Suffix(buffer: Buffer, maxBytes: number): Buffer {
  if (maxBytes <= 0) return Buffer.alloc(0);
  if (buffer.length <= maxBytes) return buffer;
  let start = buffer.length - maxBytes;
  while (start < buffer.length && (buffer[start]! & 0b1100_0000) === 0b1000_0000) start += 1;
  return buffer.subarray(start);
}

/** Decode whole characters only; `end` is the number of bytes consumed from `start`. */
async function readUtf8Page(logFile: string, start: number, length: number): Promise<{ data: string; end: number }> {
  const raw = await readFileRange(logFile, start, length);
  let begin = 0;
  while (begin < raw.length && (raw[begin]! & 0b1100_0000) === 0b1000_0000) begin += 1;
  let lead = raw.length - 1;
  while (lead >= begin && (raw[lead]! & 0b1100_0000) === 0b1000_0000) lead -= 1;
  let end = raw.length;
  if (lead >= begin) {
    const byte = raw[lead]!;
    const width = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    if (lead + width > raw.length) end = lead;
  }
  return { data: raw.subarray(begin, end).toString("utf8"), end };
}
