import type { TerminalColorPalette } from "@agent/protocol";

/* eslint-disable no-control-regex */
const ANSI_TOKEN_PATTERN = /(\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_])/gu;
const SGR_COLOR_PATTERN = /^\u001b\[([0-9;]*)m$/u;
/* eslint-enable no-control-regex */

const PROMPT_PATTERN = /^(\[[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\s+[^\]]+\][#$]|[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:[^#$>\r\n]*[#$]|PS\s+[A-Za-z]:\\[^>\r\n]*>)/u;
const SECTION_HEADER_PATTERN = /(==\s+[^=\r\n]{1,120}\s+==)/gu;
const HIGHLIGHT_TOKEN_PATTERN = new RegExp(
  [
    String.raw`(\b(?:FATAL|ERROR|ERR|EXCEPTION|FAILED|FAILURE|REFUSED|DENIED|TIMEOUT|TIMED OUT|CRITICAL|PANIC|Permission denied|not found|Connection closed|Connection refused)\b)`,
    String.raw`(\b(?:WARN(?:ING)?|DEPRECATED|RETRY(?:ING)?|SLOW)\b)`,
    String.raw`(\b(?:OK|SUCCESS|SUCCEEDED|PASSED|CONNECTED|ACTIVE|RUNNING|HEALTHY|DONE|TRUE)\b)`,
    String.raw`(\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?)?\b|\b\d{1,2}:\d{2}:\d{2}\b)`,
    String.raw`(\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b)`,
    String.raw`(\b\d+(?:\.\d+)*(?:%|ms|s|KB|MB|GB|TB|B|iB)?\b)`,
  ].join("|"),
  "giu",
);

function rgb(hex: string): string {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `${r};${g};${b}`;
}

function fg(hex: string, text: string, bold = false): string {
  const prefix = bold ? `\u001b[1;38;2;${rgb(hex)}m` : `\u001b[38;2;${rgb(hex)}m`;
  const suffix = bold ? "\u001b[22;39m" : "\u001b[39m";
  return `${prefix}${text}${suffix}`;
}

function highlightPlainSegment(text: string, palette: TerminalColorPalette, atLineStart: boolean): string {
  if (text.length === 0) return text;
  let working = text;
  let promptPrefix = "";
  if (atLineStart) {
    const promptMatch = PROMPT_PATTERN.exec(working);
    if (promptMatch !== null) {
      promptPrefix = fg(palette.prompt, promptMatch[0], true);
      working = working.slice(promptMatch[0].length);
    }
  }
  const withHeaders = working.replace(SECTION_HEADER_PATTERN, (match) => fg(palette.accent, match, true));
  // Skip inner token coloring if a section header already injected ANSI codes in this piece.
  if (withHeaders !== working && withHeaders.includes("\u001b[")) {
    const parts = withHeaders.split(ANSI_TOKEN_PATTERN);
    let insideHeader = false;
    let rebuilt = "";
    for (const part of parts) {
      if (part.startsWith("\u001b[")) {
        rebuilt += part;
        if (part.includes("38;2;")) insideHeader = true;
        else if (part === "\u001b[22;39m" || part === "\u001b[39m" || part === "\u001b[0m") insideHeader = false;
        continue;
      }
      rebuilt += insideHeader ? part : colorizeInlineTokens(part, palette);
    }
    return promptPrefix + rebuilt;
  }
  return promptPrefix + colorizeInlineTokens(working, palette);
}

function colorizeInlineTokens(text: string, palette: TerminalColorPalette): string {
  return text.replace(
    HIGHLIGHT_TOKEN_PATTERN,
    (match, errToken: string | undefined, warnToken: string | undefined, okToken: string | undefined, timeToken: string | undefined, ipToken: string | undefined) => {
      if (errToken !== undefined) return fg(palette.error, match, true);
      if (warnToken !== undefined) return fg(palette.warning, match);
      if (okToken !== undefined) return fg(palette.success, match);
      if (timeToken !== undefined) return fg(palette.brightBlack, match);
      if (ipToken !== undefined) return fg(palette.accent, match);
      return fg(palette.number, match);
    },
  );
}

function isSgrReset(params: string): boolean {
  if (params === "" || params === "0") return true;
  const codes = params.split(";").map((part) => Number.parseInt(part, 10));
  return codes.includes(0) || codes.includes(39);
}

function isSgrColorSet(params: string): boolean {
  if (params === "" || params === "0") return false;
  const codes = params.split(";").map((part) => Number.parseInt(part, 10));
  return codes.some(
    (code) => (code >= 30 && code <= 37) || (code >= 90 && code <= 97) || code === 38,
  );
}

/**
 * Adds zero-width truecolor SGR styling only to plain uncolored text runs,
 * preserving every existing ANSI escape sequence and cursor width byte-for-byte.
 */
export function highlightPlainTerminalOutput(
  input: string,
  palette: TerminalColorPalette | null,
  options: { isLiveChunk?: boolean } = {},
): string {
  if (palette === null || input.length === 0) return input;
  // Skip tiny interactive echo chunks (single keystrokes) so user typing stays instant and uncolored.
  if (options.isLiveChunk === true && input.length < 4 && !input.includes("\n")) return input;
  // Avoid altering alternate-screen escape frames directly.
  if (input.includes("\u001b[?1049h") || input.includes("\u001b[?1049l")) return input;

  const parts = input.split(ANSI_TOKEN_PATTERN);
  let hasActiveSgrColor = false;
  let atLineStart = !options.isLiveChunk || input.startsWith("[") || input.startsWith("PS ");
  let output = "";

  for (const part of parts) {
    if (part.length === 0) continue;
    if (part.startsWith("\u001b")) {
      output += part;
      const sgrMatch = SGR_COLOR_PATTERN.exec(part);
      if (sgrMatch !== null) {
        const params = sgrMatch[1] ?? "";
        if (isSgrReset(params)) hasActiveSgrColor = false;
        else if (isSgrColorSet(params)) hasActiveSgrColor = true;
      }
      if (part === "\u001b[H" || part === "\u001b[2J") atLineStart = true;
      continue;
    }
    if (hasActiveSgrColor) {
      output += part;
      atLineStart = part.endsWith("\n") || part.endsWith("\r");
      continue;
    }
    const lines = part.split(/(\r?\n|\r)/u);
    for (const piece of lines) {
      if (piece === "\n" || piece === "\r\n" || piece === "\r") {
        output += piece;
        atLineStart = true;
        continue;
      }
      if (piece.length === 0) continue;
      output += highlightPlainSegment(piece, palette, atLineStart);
      atLineStart = false;
    }
  }
  return output;
}
