const FIRST_HARD_BREAK = /[。！？!?；;\n]/u;
const FIRST_SOFT_BREAK = /[，,：:]/u;
const HARD_BREAK = /[。！？!?；;\n]/u;
const MAX_CLAUSE_CHARS = 72;
const OPEN_MARK = /[“‘「『《〈【〔（]/u;
const CLOSE_MARK = /[”’」』》〉】〕）]/u;
const SPOKEN_DIGIT = /[零〇一二三四五六七八九幺0-9０-９]/u;

function delimiterDepthAfter(text: string, depth: number): number {
  for (const ch of text) {
    if (OPEN_MARK.test(ch)) depth++;
    else if (CLOSE_MARK.test(ch)) depth = Math.max(0, depth - 1);
  }
  return depth;
}

function insideSpokenPoint(text: string, index: number, finalFlush: boolean): boolean {
  if (!/[,，、]/u.test(text[index]!)) return false;
  const left = text.slice(0, index).trimEnd();
  const right = text.slice(index + 1).trimStart();
  if (SPOKEN_DIGIT.test(left.slice(-1))) return right.startsWith("点") || (!right && !finalFlush);
  return /[零〇一二三四五六七八九幺0-9０-９][ \t]*[,，、][ \t]*点$/u.test(left)
    && (SPOKEN_DIGIT.test(right.charAt(0)) || (!right && !finalFlush));
}

const SOFT_SPLIT_MIN_CHARS = 44;
const ENGLISH_ABBREVIATION_BEFORE_DOT = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs|etc|e\.g|i\.e)$/iu;

function isEnglishSentencePeriod(buffer: string, dotIndex: number, finalFlush: boolean): boolean {
  if (buffer[dotIndex] !== "." || dotIndex <= 0) return false;
  const prev = buffer[dotIndex - 1]!;
  if (prev === ".") return false;
  const rest = buffer.slice(dotIndex + 1);
  if (rest.startsWith(".")) return false;
  const prefix = buffer.slice(0, dotIndex);
  if (ENGLISH_ABBREVIATION_BEFORE_DOT.test(prefix) || /\b(?:[A-Za-z]\.)+[A-Za-z]$/u.test(prefix)) return false;
  if (rest.length === 0) return finalFlush;
  return /^[\s"'”’)\]\p{Script=Han}]/u.test(rest);
}

function isTechnicalCodeSpan(content: string): boolean {
  const trimmed = content.trim().normalize("NFKC");
  if (trimmed.length === 0) return true;
  if (/[\u4e00-\u9fff]/u.test(trimmed)) return false;
  // Inline Markdown often highlights a measurement or IP just as it would a filename.
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/u.test(trimmed) ||
      /^(?:[<>≤≥]=?\s*)?[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[ \t]*(?:ms|[%％]))?$/iu.test(trimmed)) return false;
  if (trimmed.length > 20) return true;
  if (/[\\/_{}()=<>@$`~]/.test(trimmed)) return true;
  if (trimmed.includes("--") || trimmed.includes("::")) return true;
  if (/\.[A-Za-z0-9]{1,8}$/u.test(trimmed)) return true;
  return /\s/.test(trimmed);
}

function stripTechnicalPathsAndNoise(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?>/gu, " ")
    .replace(/file:\/\/\/[^\s，。！？；：、)）>]+/gu, " ")
    .replace(/https?:\/\/[^\s，。！？；：、)）>]+/gu, "")
    .replace(/[A-Za-z]:[/\\][^\s，。！？；：、)）>"'`]+/gu, " ")
    .replace(
      /(?:^|(?<=[\s(（"'`：:，,]))(?:\.\.?\/|\/)?(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}(?=$|[\s,，。！？；：、)）"'`])/gu,
      " ",
    )
    .replace(
      /(?:^|(?<=[\s(（"'`：:，,]))(?:\.\.?\/|\/[A-Za-z0-9_.-]+\/)[A-Za-z0-9_./-]+(?=$|[\s,，。！？；：、)）"'`])/gu,
      " ",
    )
    .replace(/\(\s*\)|（\s*）/gu, "");
}

function stripMarkdownNoise(raw: string): string {
  return stripTechnicalPathsAndNoise(
    raw
      .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
      .replace(/`([^`]*)`/gu, (_match, inner: string) =>
        isTechnicalCodeSpan(inner) ? " " : inner,
      )
      .replace(/(\*\*|__|~~)/gu, "")
      .replace(/(^|\n)\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/gu, "$1"),
  )
    .replace(/[ \t]+/gu, " ")
    .replace(/ ([，。！？；：、])/gu, "$1");
}

function isSpeakableClause(text: string): boolean {
  if (text.length === 0) return false;
  if (/^[。！？!?；;，,：:\s|_\-=*~`"'.()（）[\]{}<>/\\]+$/u.test(text)) return false;
  return /[\p{L}\p{N}]/u.test(text);
}

function isGuaranteedSkipLineStart(trimmed: string): boolean {
  if (trimmed.startsWith("|") || trimmed.startsWith("{") || trimmed.startsWith("}") || trimmed.startsWith("]")) {
    return true;
  }
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*/")) {
    return true;
  }
  if (trimmed.startsWith("<!--")) return true;
  if (/^"[A-Za-z0-9_.-]+"\s*:/u.test(trimmed)) return true;
  return /^\[\s*(?:[[\]{}"]|\d+\s*[,\]])/u.test(trimmed);
}

function couldBecomeSkipLineStart(trimmed: string): boolean {
  if (trimmed.length > 48) return false;
  if (/^(?:-{1,}|={1,}|\*{1,})[ \t]*$/u.test(trimmed)) return true;
  if (trimmed === "/" || /^<!-{0,2}$/u.test(trimmed)) return true;
  if (/^\[\s*$/u.test(trimmed)) return true;
  return /^"[A-Za-z0-9_.-]*"?\s*$/u.test(trimmed) && trimmed.length <= 24;
}

/** Splits streaming assistant text into speakable prose clauses while skipping technical blocks. */
export class StreamingSentenceSegmenter {
  private rawBuffer = "";
  private cleanBuffer = "";
  private insideCodeFence = false;
  private emittedFirstClause = false;
  private delimiterDepth = 0;
  private lineMode: "start" | "prose" | "skip" = "start";
  private pendingLinePrefix = "";
  private inlineCodeBuffer: string | null = null;
  private pendingLinkBuffer: string | null = null;

  public reset(): void {
    this.rawBuffer = "";
    this.cleanBuffer = "";
    this.insideCodeFence = false;
    this.emittedFirstClause = false;
    this.delimiterDepth = 0;
    this.lineMode = "start";
    this.pendingLinePrefix = "";
    this.inlineCodeBuffer = null;
    this.pendingLinkBuffer = null;
  }

  public push(delta: string, earlyVoicePhrases = false): string[] {
    if (delta.length === 0) return [];
    this.rawBuffer += delta;
    return this.drain(false, earlyVoicePhrases);
  }

  public flush(): string[] {
    const clauses = this.drain(true);
    this.delimiterDepth = 0;
    const leftover = stripMarkdownNoise(this.cleanBuffer).trim();
    this.cleanBuffer = "";
    if (leftover.length >= 2 && isSpeakableClause(leftover)) {
      this.emittedFirstClause = true;
      clauses.push(leftover);
    } else if (leftover.length === 1 && /[\p{L}\p{N}]/u.test(leftover)) {
      this.emittedFirstClause = true;
      clauses.push(leftover);
    }
    return clauses;
  }

  private filterInlineTokens(text: string, finalFlush: boolean): string {
    let out = "";
    for (const ch of text) {
      if (this.inlineCodeBuffer !== null) {
        if (ch === "`") {
          out += isTechnicalCodeSpan(this.inlineCodeBuffer) ? " " : this.inlineCodeBuffer;
          this.inlineCodeBuffer = null;
        } else if (ch === "\n" || this.inlineCodeBuffer.length >= 48) {
          out += `${this.inlineCodeBuffer}${ch}`;
          this.inlineCodeBuffer = null;
        } else {
          this.inlineCodeBuffer += ch;
        }
        continue;
      }

      if (this.pendingLinkBuffer !== null) {
        this.pendingLinkBuffer += ch;
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(this.pendingLinkBuffer);
        if (linkMatch !== null) {
          out += linkMatch[1] ?? "";
          this.pendingLinkBuffer = null;
        } else if (
          ch === "\n" ||
          this.pendingLinkBuffer.length >= 120 ||
          /^\[[^\]]+\][^(]/u.test(this.pendingLinkBuffer)
        ) {
          out += this.pendingLinkBuffer;
          this.pendingLinkBuffer = null;
        }
        continue;
      }

      if (ch === "`") {
        this.inlineCodeBuffer = "";
      } else if (ch === "[") {
        this.pendingLinkBuffer = "[";
      } else {
        out += ch;
      }
    }

    if (finalFlush) {
      if (this.inlineCodeBuffer !== null) {
        if (!isTechnicalCodeSpan(this.inlineCodeBuffer)) {
          out += this.inlineCodeBuffer;
        }
        this.inlineCodeBuffer = null;
      }
      if (this.pendingLinkBuffer !== null) {
        out += this.pendingLinkBuffer;
        this.pendingLinkBuffer = null;
      }
    }
    return out;
  }

  private filterNonProseLines(text: string, finalFlush: boolean): string {
    let prose = "";
    for (const ch of text) {
      if (this.lineMode === "skip") {
        if (ch === "\n") {
          this.lineMode = "start";
          this.pendingLinePrefix = "";
          prose += "\n";
        }
        continue;
      }

      if (this.lineMode === "start") {
        if (ch === "\n") {
          const trimmed = this.pendingLinePrefix.trimStart();
          this.pendingLinePrefix = "";
          if (
            trimmed.length === 0 ||
            trimmed === "[" ||
            isGuaranteedSkipLineStart(trimmed) ||
            /^(?:-{3,}|={3,}|\*{3,})[ \t]*$/u.test(trimmed)
          ) {
            prose += "\n";
          } else {
            prose += `${this.filterInlineTokens(trimmed, false)}\n`;
          }
          continue;
        }

        this.pendingLinePrefix += ch;
        const trimmed = this.pendingLinePrefix.trimStart();
        if (trimmed.length === 0) continue;

        if (isGuaranteedSkipLineStart(trimmed)) {
          this.lineMode = "skip";
          this.pendingLinePrefix = "";
          continue;
        }
        if (couldBecomeSkipLineStart(trimmed)) continue;

        this.lineMode = "prose";
        const released = this.pendingLinePrefix;
        this.pendingLinePrefix = "";
        prose += this.filterInlineTokens(released, false);
        continue;
      }

      if (ch === "\n") {
        this.lineMode = "start";
      }
      prose += this.filterInlineTokens(ch, false);
    }

    if (finalFlush) {
      if (this.lineMode === "start" && this.pendingLinePrefix.length > 0) {
        const trimmed = this.pendingLinePrefix.trimStart();
        this.pendingLinePrefix = "";
        const skipTail =
          trimmed === "[" ||
          isGuaranteedSkipLineStart(trimmed) ||
          /^(?:-{3,}|={3,}|\*{3,})[ \t]*$/u.test(trimmed);
        if (!skipTail) {
          prose += this.filterInlineTokens(trimmed, true);
        }
      } else {
        prose += this.filterInlineTokens("", true);
      }
    }

    return prose;
  }

  private consumeCleanText(finalFlush: boolean): string {
    let speakable = "";
    while (this.rawBuffer.length > 0) {
      const fenceIndex = this.rawBuffer.indexOf("```");
      if (fenceIndex < 0) {
        if (!this.insideCodeFence) {
          // Hold a trailing "`" / "``" so split code fences don't speak backticks.
          if (!finalFlush && this.rawBuffer.endsWith("`")) {
            const safeLength = Math.max(0, this.rawBuffer.length - 2);
            speakable += this.rawBuffer.slice(0, safeLength);
            this.rawBuffer = this.rawBuffer.slice(safeLength);
          } else {
            speakable += this.rawBuffer;
            this.rawBuffer = "";
          }
        } else if (finalFlush) {
          this.rawBuffer = "";
        }
        break;
      }
      if (!this.insideCodeFence) {
        const before = this.rawBuffer.slice(0, fenceIndex);
        speakable += before;
        if (before.trim().length > 0 && !/[。！？!?；;：:\n]\s*$/u.test(before)) {
          speakable += "\n";
        }
      }
      this.insideCodeFence = !this.insideCodeFence;
      this.rawBuffer = this.rawBuffer.slice(fenceIndex + 3);
      if (!this.insideCodeFence) {
        this.lineMode = "start";
        this.pendingLinePrefix = "";
      }
    }
    const lineFiltered = this.filterNonProseLines(speakable, finalFlush);
    return stripMarkdownNoise(lineFiltered);
  }

  private drain(finalFlush: boolean, earlyVoicePhrases = false): string[] {
    this.cleanBuffer += this.consumeCleanText(finalFlush);
    const clauses: string[] = [];

    while (true) {
      const next = this.extractNextClause(finalFlush, earlyVoicePhrases);
      if (next === null) break;
      this.emittedFirstClause = true;
      clauses.push(next);
    }
    return clauses;
  }

  private takePiece(end: number): string {
    const piece = this.cleanBuffer.slice(0, end);
    this.delimiterDepth = delimiterDepthAfter(piece, this.delimiterDepth);
    this.cleanBuffer = this.cleanBuffer.slice(end);
    return stripMarkdownNoise(piece).trim();
  }

  private extractNextClause(finalFlush: boolean, earlyVoicePhrases = false): string | null {
    const trimmedStart = this.cleanBuffer.replace(/^[，,：:\s]+/u, "");
    if (trimmedStart !== this.cleanBuffer) this.cleanBuffer = trimmedStart;
    if (this.cleanBuffer.length === 0) return null;

    for (let i = 0; i < this.cleanBuffer.length; i += 1) {
      const ch = this.cleanBuffer[i]!;
      if (HARD_BREAK.test(ch) || isEnglishSentencePeriod(this.cleanBuffer, i, finalFlush)) {
        let end = i + 1;
        while (end < this.cleanBuffer.length && CLOSE_MARK.test(this.cleanBuffer[end]!)) end++;
        if (!finalFlush && end === this.cleanBuffer.length && delimiterDepthAfter(this.cleanBuffer, this.delimiterDepth) > 0) return null;
        const piece = this.takePiece(end);
        if (!isSpeakableClause(piece) || piece.length < 2) {
          if (piece.length === 1 && /[\p{L}\p{N}]/u.test(piece)) return piece;
          return this.extractNextClause(finalFlush, earlyVoicePhrases);
        }
        return piece;
      }
      if (FIRST_SOFT_BREAK.test(ch)) {
        // Avoid splitting mid-token on URL schemes ("https:") or drive prefixes ("D:").
        const prev = i > 0 ? this.cleanBuffer[i - 1]! : "";
        const rest = this.cleanBuffer.slice(i + 1);
        if (/[0-9０-９]/u.test(prev) && (/^[0-9０-９]/u.test(rest) || (!finalFlush && !rest))) continue;
        if (
          ch === ":" &&
          /[A-Za-z]/.test(prev) &&
          (rest.startsWith("//") || rest.startsWith("\\") || (!finalFlush && rest.length < 2))
        ) {
          continue;
        }
        if (insideSpokenPoint(this.cleanBuffer, i, finalFlush)) continue;
        const shouldSplit =
          (!this.emittedFirstClause && i + 1 >= (earlyVoicePhrases ? 3 : 5)) ||
          (this.emittedFirstClause && i + 1 >= SOFT_SPLIT_MIN_CHARS);
        if (shouldSplit) {
          const piece = this.takePiece(i + 1);
          if (isSpeakableClause(piece)) return piece;
          return this.extractNextClause(finalFlush, earlyVoicePhrases);
        }
      }
    }

    if (this.cleanBuffer.length >= MAX_CLAUSE_CHARS) {
      let splitAt = -1;
      for (let i = MAX_CLAUSE_CHARS - 1; i >= 24; i -= 1) {
        const ch = this.cleanBuffer[i]!;
        if (insideSpokenPoint(this.cleanBuffer, i, finalFlush)) continue;
        if (FIRST_HARD_BREAK.test(ch) || FIRST_SOFT_BREAK.test(ch) || ch === " ") {
          splitAt = i + 1;
          break;
        }
      }
      if (splitAt < 0) splitAt = MAX_CLAUSE_CHARS;
      // The next delta may finish an address or the unit after a number.
      const numericTail = /(?:[+＋－-]?[0-9０-９][0-9０-９.．,，]*[ \t\u3000]*[mｍ]?|[零〇一二三四五六七八九幺][零〇一二三四五六七八九幺点,，、 \t]*)$/iu.exec(this.cleanBuffer.slice(0, splitAt));
      if (numericTail && numericTail.index > 0) splitAt = numericTail.index;
      const piece = this.takePiece(splitAt);
      if (isSpeakableClause(piece)) return piece;
      return this.extractNextClause(finalFlush, earlyVoicePhrases);
    }

    return null;
  }
}
