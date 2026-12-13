export const PASTED_TEXT_ATTACHMENT_MAX_CHARS = 20_000;

/** Reuse the normal attachment path for large clipboard text, preserving its bytes. */
export function createPastedTextAttachment(text: string): File | null {
  if (text.length <= PASTED_TEXT_ATTACHMENT_MAX_CHARS) return null;

  // Count Unicode code points and treat Windows CRLF as one editor newline.
  // Stop at the first excess character without splitting the whole clipboard.
  let length = 0;
  let previousWasCR = false;
  for (const character of text) {
    if (!previousWasCR || character !== "\n") length += 1;
    if (length > PASTED_TEXT_ATTACHMENT_MAX_CHARS) {
      return new File([text], `粘贴文本-${Date.now()}.txt`, { type: "text/plain" });
    }
    previousWasCR = character === "\r";
  }
  return null;
}
