import { describe, expect, it } from "vitest";
import { resolveTerminalColorPalette } from "@agent/protocol";
import { visiblePtyTranscript } from "@/shared/ui/terminal-replay.js";
import { highlightPlainTerminalOutput } from "./terminal-semantic-highlighter.js";

describe("highlightPlainTerminalOutput", () => {
  const asterPalette = resolveTerminalColorPalette("aster-dark");

  it("returns input untouched when following terminal colors", () => {
    const sample = "[root@srv ~]# ERROR 192.0.2.21 100.50\r\n";
    expect(highlightPlainTerminalOutput(sample, null)).toBe(sample);
  });

  it("highlights plain SSH prompts, timestamps, IPs, numbers, and status words without changing visible text", () => {
    const sample = "[root@hist-srv-01 ~]# pidstat 2 2\r\n17:16:22 100.50 192.0.2.21 OK WARN ERROR\r\n";
    const highlighted = highlightPlainTerminalOutput(sample, asterPalette);
    expect(highlighted).toContain("\u001b[1;38;2;");
    expect(highlighted).toContain("\u001b[38;2;");
    expect(visiblePtyTranscript(highlighted, undefined)).toBe(visiblePtyTranscript(sample, undefined));
  });

  it("skips existing ANSI-colored runs, alternate-screen frames, and tiny live keystrokes", () => {
    const colored = "\u001b[31mERROR 123\u001b[0m";
    expect(highlightPlainTerminalOutput(colored, asterPalette)).toBe(colored);

    const altScreen = "\u001b[?1049hERROR 123\u001b[?1049l";
    expect(highlightPlainTerminalOutput(altScreen, asterPalette)).toBe(altScreen);

    expect(highlightPlainTerminalOutput("ls", asterPalette, { isLiveChunk: true })).toBe("ls");
  });
});
