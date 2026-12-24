import { describe, expect, it, vi } from "vitest";
import { loadTerminalTranscript, MAX_REPLAY_PAGES, REPLAY_PAGE_CHARS } from "./terminal-transcript-loader.js";

/** A persisted log whose pages end a few bytes early, like a page cut before a split character. */
function fakeLog(byteLength: number) {
  const read = vi.fn(({ afterCursor }: { afterCursor: number }) => {
    const nextCursor = Math.min(byteLength, afterCursor + REPLAY_PAGE_CHARS - 2);
    return Promise.resolve({
      data: `[${afterCursor}-${nextCursor}]`, nextCursor, truncated: nextCursor < byteLength, byteLength,
    });
  });
  return { read, client: { readTerminalSessionOutput: read } };
}

describe("loadTerminalTranscript", () => {
  it("continues from the returned cursor instead of fixed offsets", async () => {
    const { client } = fakeLog(150_000);
    await expect(loadTerminalTranscript(client, "session")).resolves.toEqual({
      data: "[0-65534][65534-131068][131068-150000]",
      skippedOlder: false,
    });
  });

  it("starts near the end of an oversized log and still reaches the newest byte", async () => {
    const byteLength = REPLAY_PAGE_CHARS * MAX_REPLAY_PAGES * 2;
    const { client } = fakeLog(byteLength);
    const result = await loadTerminalTranscript(client, "session");
    expect(result.skippedOlder).toBe(true);
    expect(result.data.startsWith(`[${byteLength / 2}-`)).toBe(true);
    expect(result.data.endsWith(`-${byteLength}]`)).toBe(true);
  });
});
