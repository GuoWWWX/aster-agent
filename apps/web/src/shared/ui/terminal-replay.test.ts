import { describe, expect, it } from "vitest";
import { visiblePtyTranscript } from "./terminal-replay.js";
describe("historical PTY transcript", () => {
  it("replays cursor movement and erases a previous shell suggestion", () => {
    const transcript = "PS> ssh stale\x1b[1;5Hssh fixture\x1b[K\r\nPassword: ";
    expect(visiblePtyTranscript(transcript, "ssh fixture")).toBe("Password:");
  });
  it("handles carriage-return and backspace edits, split escapes and Chinese output", () => {
    const chunks = ["progress 100%\rprogress 1", "\x1b[", "K\r\nabX\b", "c\r\n\x1b[32m", "中文输出\x1b[0m"];
    expect(visiblePtyTranscript(chunks.join(""))).toBe("progress 1\nabc\n中文输出");
  });
  it("handles bounded cursor coordinates", () => {
    expect(visiblePtyTranscript("\x1b[999999;999999Hend").endsWith("d")).toBe(true);
  });
  it("skips untouched blank rows created by incremental absolute cursor jumps", () => {
    const slice = "\r\n\x1b[?25lWelcome to Kylin\x1b[8;1H * Management: ok\r\nLast login: now\r\nuser@host:~$ ";
    expect(visiblePtyTranscript(slice)).toBe("Welcome to Kylin\n * Management: ok\nLast login: now\nuser@host:~$");
  });
  it("preserves intentional blank lines emitted by newlines", () => {
    expect(visiblePtyTranscript("first\r\n\r\nsecond")).toBe("first\n\nsecond");
  });
  it("accounts for East Asian wide character cell widths during cursor positioning", () => {
    expect(visiblePtyTranscript("中文\x1b[1;5Hx\r\n测试\b!")).toBe("中文x\n测 !");
  });
  it("drops duplicate PSReadLine prediction and redrawn command echo lines", () => {
    const cmd = "ssh -p 2222 dev@127.0.0.1";
    const raw = `s\x1b[2msh -p 2222 dev@127.0.0.1\x1b[5;4H\x1b[m\bssh -p 2222 dev@127.0.0.1\r\n`;
    expect(visiblePtyTranscript(raw, cmd)).toBe("");
  });
});
