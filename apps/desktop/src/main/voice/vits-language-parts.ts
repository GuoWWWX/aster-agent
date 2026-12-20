export type VitsLanguagePart = { text: string; english: boolean; weight: number };

/** Keep Latin words, dates, version numbers and adjacent punctuation together; never split an English phrase into letters. */
export function splitVitsLanguages(text: string): VitsLanguagePart[] {
  const parts: VitsLanguagePart[] = [];
  let start = 0, weight = 0;
  let english: boolean | undefined;
  for (const token of text.matchAll(/(?:\p{N}+[.\d]*)?\p{Script=Latin}[\p{Script=Latin}\p{M}\p{N}'’_+.#-]*|\p{L}/gu)) {
    const next = /\p{Script=Latin}/u.test(token[0]);
    if (english !== undefined && english !== next) {
      parts.push({ text: text.slice(start, token.index), english, weight });
      start = token.index;
      weight = 0;
    }
    english = next;
    weight++;
  }
  parts.push({ text: text.slice(start), english: english ?? false, weight: Math.max(1, weight) });
  return parts;
}
