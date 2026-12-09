export type ComposerMarkdownTokenKind =
  | "syntax"
  | "heading"
  | "bold"
  | "italic"
  | "code"
  | "strike"
  | "quote"
  | "list"
  | "link-text"
  | "link-url"
  | "code-fence";

export interface ComposerMarkdownToken {
  start: number;
  end: number;
  kind: ComposerMarkdownTokenKind;
}

function pushToken(
  tokens: ComposerMarkdownToken[],
  start: number,
  end: number,
  kind: ComposerMarkdownTokenKind,
): void {
  if (end > start) tokens.push({ start, end, kind });
}

function findInlineClosing(
  text: string,
  from: number,
  delimiter: string,
): number {
  let index = from;
  while (index < text.length) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text.startsWith(delimiter, index)) {
      if (index === from || /\s/u.test(text[index - 1] ?? "")) return -1;
      return index;
    }
    index += 1;
  }
  return -1;
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}_]/u.test(char);
}

function tokenizeInlineLine(
  text: string,
  baseOffset: number,
  tokens: ComposerMarkdownToken[],
): void {
  let index = 0;
  while (index < text.length) {
    const ch = text[index]!;
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === "`") {
      let tickEnd = index;
      while (tickEnd < text.length && text[tickEnd] === "`") tickEnd += 1;
      const ticks = text.slice(index, tickEnd);
      const closeIndex = text.indexOf(ticks, tickEnd);
      if (closeIndex > tickEnd) {
        pushToken(tokens, baseOffset + index, baseOffset + tickEnd, "syntax");
        pushToken(tokens, baseOffset + tickEnd, baseOffset + closeIndex, "code");
        pushToken(tokens, baseOffset + closeIndex, baseOffset + closeIndex + ticks.length, "syntax");
        index = closeIndex + ticks.length;
        continue;
      }
      index = tickEnd;
      continue;
    }
    if (ch === "[") {
      const closeBracket = text.indexOf("]", index + 1);
      if (closeBracket > index + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen >= closeBracket + 2) {
          pushToken(tokens, baseOffset + index, baseOffset + index + 1, "syntax");
          pushToken(tokens, baseOffset + index + 1, baseOffset + closeBracket, "link-text");
          pushToken(tokens, baseOffset + closeBracket, baseOffset + closeBracket + 2, "syntax");
          pushToken(tokens, baseOffset + closeBracket + 2, baseOffset + closeParen, "link-url");
          pushToken(tokens, baseOffset + closeParen, baseOffset + closeParen + 1, "syntax");
          index = closeParen + 1;
          continue;
        }
      }
    }
    if (text.startsWith("~~", index) && index + 2 < text.length && !/\s/u.test(text[index + 2]!)) {
      const closeIndex = findInlineClosing(text, index + 2, "~~");
      if (closeIndex > index + 2) {
        pushToken(tokens, baseOffset + index, baseOffset + index + 2, "syntax");
        pushToken(tokens, baseOffset + index + 2, baseOffset + closeIndex, "strike");
        pushToken(tokens, baseOffset + closeIndex, baseOffset + closeIndex + 2, "syntax");
        index = closeIndex + 2;
        continue;
      }
    }
    if (text.startsWith("**", index) && index + 2 < text.length && !/\s/u.test(text[index + 2]!)) {
      const closeIndex = findInlineClosing(text, index + 2, "**");
      if (closeIndex > index + 2) {
        pushToken(tokens, baseOffset + index, baseOffset + index + 2, "syntax");
        pushToken(tokens, baseOffset + index + 2, baseOffset + closeIndex, "bold");
        pushToken(tokens, baseOffset + closeIndex, baseOffset + closeIndex + 2, "syntax");
        index = closeIndex + 2;
        continue;
      }
    }
    if (
      text.startsWith("__", index)
      && !isWordChar(text[index - 1])
      && index + 2 < text.length
      && !/\s/u.test(text[index + 2]!)
    ) {
      const closeIndex = findInlineClosing(text, index + 2, "__");
      if (closeIndex > index + 2 && !isWordChar(text[closeIndex + 2])) {
        pushToken(tokens, baseOffset + index, baseOffset + index + 2, "syntax");
        pushToken(tokens, baseOffset + index + 2, baseOffset + closeIndex, "bold");
        pushToken(tokens, baseOffset + closeIndex, baseOffset + closeIndex + 2, "syntax");
        index = closeIndex + 2;
        continue;
      }
    }
    if (
      ch === "*"
      && text[index + 1] !== "*"
      && index + 1 < text.length
      && !/\s/u.test(text[index + 1]!)
    ) {
      let searchFrom = index + 1;
      let closeIndex = -1;
      while (searchFrom < text.length) {
        if (text[searchFrom] === "\\") {
          searchFrom += 2;
          continue;
        }
        if (text[searchFrom] === "*" && text[searchFrom + 1] !== "*") {
          if (!/\s/u.test(text[searchFrom - 1] ?? "")) {
            closeIndex = searchFrom;
            break;
          }
        }
        searchFrom += 1;
      }
      if (closeIndex > index + 1) {
        pushToken(tokens, baseOffset + index, baseOffset + index + 1, "syntax");
        pushToken(tokens, baseOffset + index + 1, baseOffset + closeIndex, "italic");
        pushToken(tokens, baseOffset + closeIndex, baseOffset + closeIndex + 1, "syntax");
        index = closeIndex + 1;
        continue;
      }
    }
    index += 1;
  }
}

/**
 * Produces strictly sorted, non-overlapping Markdown highlight spans over raw composer text.
 * Styled without metric shifts (no font-size/weight/padding changes) so caret alignment matches `<textarea>`.
 */
export function tokenizeComposerMarkdown(text: string): ComposerMarkdownToken[] {
  if (text.length === 0) return [];
  const tokens: ComposerMarkdownToken[] = [];
  let offset = 0;
  let activeFence: { marker: string; length: number } | null = null;

  while (offset < text.length) {
    const newlineIndex = text.indexOf("\n", offset);
    const lineEnd = newlineIndex === -1 ? text.length : newlineIndex;
    const rawLine = text.slice(offset, lineEnd);
    const trimmedRight = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const effectiveEnd = offset + trimmedRight.length;

    const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u.exec(trimmedRight);
    if (activeFence !== null) {
      if (
        fenceMatch !== null
        && fenceMatch[1]![0] === activeFence.marker
        && fenceMatch[1]!.length >= activeFence.length
        && fenceMatch[2]!.trim().length === 0
      ) {
        pushToken(tokens, offset, effectiveEnd, "code-fence");
        activeFence = null;
      } else {
        pushToken(tokens, offset, effectiveEnd, "code");
      }
      offset = newlineIndex === -1 ? text.length : newlineIndex + 1;
      continue;
    }

    if (
      fenceMatch !== null
      && (fenceMatch[1]![0] === "~" || !fenceMatch[2]!.includes("`"))
    ) {
      pushToken(tokens, offset, effectiveEnd, "code-fence");
      activeFence = { marker: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      offset = newlineIndex === -1 ? text.length : newlineIndex + 1;
      continue;
    }

    if (/^[ \t]{0,3}(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/u.test(trimmedRight)) {
      pushToken(tokens, offset, effectiveEnd, "syntax");
      offset = newlineIndex === -1 ? text.length : newlineIndex + 1;
      continue;
    }

    const headingMatch = /^([ \t]{0,3})(#{1,6}[ \t]+)(.*)$/u.exec(trimmedRight);
    if (headingMatch !== null) {
      const markerStart = offset + headingMatch[1]!.length;
      const textStart = markerStart + headingMatch[2]!.length;
      pushToken(tokens, markerStart, textStart, "syntax");
      pushToken(tokens, textStart, effectiveEnd, "heading");
      offset = newlineIndex === -1 ? text.length : newlineIndex + 1;
      continue;
    }

    let inlineStart = 0;
    const quoteMatch = /^([ \t]{0,3}(?:>[ \t]?)+)/u.exec(trimmedRight);
    if (quoteMatch !== null) {
      pushToken(tokens, offset, offset + quoteMatch[1]!.length, "quote");
      inlineStart = quoteMatch[1]!.length;
    }

    const restAfterQuote = trimmedRight.slice(inlineStart);
    const listMatch = /^([ \t]{0,4}(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/u.exec(restAfterQuote);
    if (listMatch !== null) {
      const listOffset = offset + inlineStart;
      pushToken(tokens, listOffset, listOffset + listMatch[1]!.length, "list");
      inlineStart += listMatch[1]!.length;
    }

    if (inlineStart < trimmedRight.length) {
      tokenizeInlineLine(trimmedRight.slice(inlineStart), offset + inlineStart, tokens);
    }

    offset = newlineIndex === -1 ? text.length : newlineIndex + 1;
  }

  return tokens;
}
