// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import {
  createPastedTextAttachment,
  PASTED_TEXT_ATTACHMENT_MAX_CHARS,
} from "./pasted-text-attachment.js";

it("keeps up to 20,000 characters editable, regardless of line count", () => {
  expect(PASTED_TEXT_ATTACHMENT_MAX_CHARS).toBe(20_000);
  expect(createPastedTextAttachment("字".repeat(PASTED_TEXT_ATTACHMENT_MAX_CHARS))).toBeNull();
  expect(createPastedTextAttachment("字".repeat(PASTED_TEXT_ATTACHMENT_MAX_CHARS + 1))?.type).toBe("text/plain");
  for (const newline of ["\n", "\r\n", "\r"]) {
    const text = ("行😀" + newline).repeat(6_666) + "结束";
    expect(createPastedTextAttachment(text)).toBeNull();
    expect(createPastedTextAttachment(text + "！")?.name).toMatch(/\.txt$/);
  }
});

it("preserves UTF-8 text, whitespace and line endings in the TXT bytes", async () => {
  vi.spyOn(Date, "now").mockReturnValue(123);
  const text = `  中文 😀\r\n${"完整原文\n".repeat(4_001)}末尾  `;
  try {
    const file = createPastedTextAttachment(text)!;
    expect(file.name).toBe("粘贴文本-123.txt");
    const contents = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Expected text from FileReader."));
      };
      reader.onerror = reject;
      reader.readAsText(file, "utf-8");
    });
    expect(contents).toBe(text);
  } finally {
    vi.restoreAllMocks();
  }
});
