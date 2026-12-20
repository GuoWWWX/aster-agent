/** A complete short reply is fastest in one pass. For a longer reply use a balanced natural pause
 * so the first part can cover synthesis of the second without repeated decoder starts. */
export function qwenSpeechPhrases(input: string): string[] {
  const text = input.trim();
  if (!text) return [];
  if (speechUnitCount(text) <= 14) return [text];
  const totalMs = estimatePhraseMs(text);
  let split = 0, bestDifference = Infinity;
  for (const mark of text.matchAll(/[，。！？；\n]|[,;!?](?=\s|$|\p{Script=Han})|(?<=\p{Script=Han})\.(?=\s|$|\p{Script=Han})/gu)) {
    const end = mark.index + mark[0].length;
    const right = text.slice(end).trim();
    if (!right) break;
    const leftMs = estimatePhraseMs(text.slice(0, end));
    if (leftMs < totalMs * 0.28 || leftMs > totalMs * 0.76) continue;
    const difference = Math.abs(leftMs - 0.52 * totalMs);
    if (difference < bestDifference) { bestDifference = difference; split = end; }
  }
  return split ? [text.slice(0, split), text.slice(split).trimStart()] : [text];
}

// Estimate the next phrase's spoken duration when deciding how much of its synthesis to overlap with playback.
export function estimatePhraseMs(text: string): number {
  const words = text.match(/[\p{Script=Latin}\p{N}]+(?:['’.-][\p{Script=Latin}\p{N}]+)*|\p{L}/gu) ?? [];
  return 200 + words.reduce((ms, word) => ms + (/\p{Script=Latin}/u.test(word) ? 460 : 275), 0);
}

export function speechUnitCount(text: string): number {
  return Math.max(1, Array.from(text.matchAll(/[\p{Script=Latin}\p{N}]+(?:['’.-][\p{Script=Latin}\p{N}]+)*|\p{L}/gu)).length);
}
