/** Keep complete Latin words and numbers together. Offsets refer to the original, punctuated string. */
function units(text: string) {
  return Array.from(text.matchAll(/[\p{Script=Latin}\p{N}]+(?:['’][\p{Script=Latin}]+)*|[\p{L}]/gu),
    match => ({ key: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));
}

type Units = ReturnType<typeof units>;

function findAnchor(tokens: Units, anchor: Units): number {
  let found = -1;
  for (let i = 0; i <= tokens.length - anchor.length; i++) {
    if (!anchor.every((token, j) => token.key === tokens[i + j]!.key)) continue;
    if (found >= 0) return -1;
    found = i;
  }
  return found;
}

/** Only take words around the pause from the second decode. Keep names, numbers and formatting outside it. */
export function reconcileSpeechBoundary(left: string, right: string, decoded: string): string | null {
  const before = units(left), after = units(right), combined = units(decoded);
  if (before.length < 2 || after.length < 2 || !combined.length) return null;
  const leftEnd = Math.max(Math.min(2, before.length - 1), before.length - 2);
  const rightStart = Math.min(2, Math.max(1, after.length - 2));
  const leftAnchor = before.slice(Math.max(0, leftEnd - 2), leftEnd);
  const rightAnchor = after.slice(rightStart, rightStart + 2);
  const leftIndex = findAnchor(combined, leftAnchor), rightIndex = findAnchor(combined, rightAnchor);
  if (leftIndex < 0 || rightIndex < leftIndex + leftAnchor.length) return null;
  const first = leftIndex + leftAnchor.length;
  const expected = before.length - leftEnd + rightStart;
  if (Math.abs(rightIndex - first - expected) > 2) return null;
  return left.slice(0, leftAnchor.at(-1)!.end)
    + decoded.slice(combined[first - 1]!.end, combined[rightIndex]!.start)
    + right.slice(rightAnchor[0]!.start);
}
