export const PASTED_TEXT_ATTACHMENT_MAX_CHARS = 4_000;
export const PASTED_TEXT_ATTACHMENT_MAX_LINES = 40;

/** Reuse the normal attachment path for large clipboard text, preserving its bytes. */
export function createPastedTextAttachment(text: string): File | null {
  if (
    text.length <= PASTED_TEXT_ATTACHMENT_MAX_CHARS
    && text.split(/\r\n|\r|\n/).length <= PASTED_TEXT_ATTACHMENT_MAX_LINES
  ) {
    return null;
  }
  return new File([text], `粘贴文本-${Date.now()}.txt`, { type: "text/plain" });
}
