import { describe, expect, it } from "vitest";
import {
  DEFAULT_UI_LANGUAGE,
  TOOL_DISPLAY_CATALOG,
  getToolDisplayMetadata,
  getToolDisplayName,
  isRecord,
  listToolDisplayMetadata,
  normalizeUiLanguage,
  uiLanguageSchema,
} from "../index.js";

describe("tool-catalog & ui language", () => {
  it("normalizes supported locales cleanly", () => {
    expect(DEFAULT_UI_LANGUAGE).toBe("zh-CN");
    expect(uiLanguageSchema.parse("en-US")).toBe("en-US");
    expect(normalizeUiLanguage("en-US")).toBe("en-US");
    expect(normalizeUiLanguage("en")).toBe("en-US");
    expect(normalizeUiLanguage("zh-CN")).toBe("zh-CN");
    expect(normalizeUiLanguage(null)).toBe("zh-CN");
  });

  it("provides Chinese and English display names for built-in tools", () => {
    expect(getToolDisplayName("view_attachments", "zh-CN")).toBe("查看图片");
    expect(getToolDisplayName("view_attachments", "en-US")).toBe("View Images");
    expect(getToolDisplayName("run_command", "zh-CN")).toBe("运行命令");
    expect(getToolDisplayName("run_command", "en-US")).toBe("Run Command");
    expect(getToolDisplayName("read_tool_output", "zh-CN")).toBe("读取输出日志");
    expect(getToolDisplayName("read_tool_output", "en-US")).toBe("Read Tool Output");
    expect(getToolDisplayMetadata("computer_use")?.category).toBe("computer");
    expect(listToolDisplayMetadata().length).toBe(Object.keys(TOOL_DISPLAY_CATALOG).length);
    for (const item of listToolDisplayMetadata()) {
      expect(item.displayName["zh-CN"].trim().length).toBeGreaterThan(0);
      expect(item.displayName["en-US"].trim().length).toBeGreaterThan(0);
    }
  });

  it("formats unknown and MCP tool names cleanly", () => {
    expect(getToolDisplayName("mcp__github__search_issues", "en-US")).toBe("github · Search Issues");
    expect(getToolDisplayName("mcp__github__search_issues", "zh-CN")).toBe("github · search_issues");
    expect(getToolDisplayName("custom_action", "en-US")).toBe("Custom Action");
    expect(getToolDisplayName("custom_action", "zh-CN")).toBe("custom_action");
  });

  it("validates plain object records consistently", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("text")).toBe(false);
  });
});
