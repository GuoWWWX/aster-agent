import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION } from "@agent/protocol";
import { parseMemoryMarkdown, serializeMemoryMarkdown } from "./memory-markdown-codec.js";
import { buildMemoryPrompt, buildPersonalizationPrompt } from "./memory-prompt-builder.js";
import { MemoryStore } from "./memory-store.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(path.join(os.tmpdir(), "aster-memory-test-"));
});

afterEach(() => {
  rmSync(tempDir, { force: true, recursive: true });
});

describe("MemoryStore & Markdown codec", () => {
  it("serializes and parses Markdown cleanly and recovers manually edited plain bullets", () => {
    const store = new MemoryStore(tempDir, () => new Date("2026-12-06T12:00:00.000Z"));
    const saved = store.upsertEntry({
      category: "preference",
      content: "回答先给结论，避免大段铺垫",
      pinned: true,
      scope: "global",
      source: "manual",
    });

    const mdPath = store.getScopeFilePath("global", null);
    const rawMarkdown = readFileSync(mdPath, "utf8");
    expect(rawMarkdown).toContain("## 偏好");
    expect(rawMarkdown).toContain(saved.id);

    // Append a plain hand-written Markdown bullet under another heading without inline metadata.
    const editedMarkdown = `${rawMarkdown}\n## 长期约定\n- 禁止自动执行 git push\n`;
    writeFileSync(mdPath, editedMarkdown, "utf8");

    const entries = store.listEntries({ scope: "global" });
    expect(entries).toHaveLength(2);
    const manualRule = entries.find((item) => item.content === "禁止自动执行 git push");
    expect(manualRule).toMatchObject({
      category: "rule",
      pinned: false,
      scope: "global",
      source: "manual",
    });

    const reparsed = parseMemoryMarkdown(
      serializeMemoryMarkdown({
        companionId: null,
        entries,
        lastConsolidatedAt: "2026-12-06T12:00:00.000Z",
        lastConsolidatedSequence: 42,
        scope: "global",
        title: "全局个人长期记忆",
      }),
      { companionId: null, fallbackTimestamp: "2026-12-06T12:00:00.000Z", scope: "global" },
    );
    expect(reparsed.lastConsolidatedSequence).toBe(42);
    expect(reparsed.entries).toHaveLength(2);
  });

  it("ranks bilingual keyword matches without embeddings and deduplicates matching entries", () => {
    const store = new MemoryStore(tempDir, () => new Date("2026-12-06T12:00:00.000Z"));
    store.upsertEntry({
      category: "fact",
      companionId: "global-companion",
      content: "用户主要使用 pnpm 管理 TypeScript Monorepo 依赖",
      scope: "companion",
    });
    store.upsertEntry({
      category: "preference",
      companionId: "global-companion",
      content: "平时早餐偏好 美式咖啡",
      scope: "companion",
    });
    // Duplicate with extra whitespace/newlines updates rather than creating a second entry.
    store.upsertEntry({
      category: "rule",
      companionId: "global-companion",
      content: "  平时早餐偏好\n   美式咖啡  ",
      scope: "companion",
    });

    const allCompanion = store.listEntries({ companionId: "global-companion", scope: "companion" });
    expect(allCompanion).toHaveLength(2);

    const results = store.searchEntries({
      companionId: "global-companion",
      query: "请帮我看下 TypeScript pnpm 依赖问题",
      scope: "companion",
    });
    expect(results[0]?.content).toContain("pnpm");
  });

  it("respects memory.enabled=false while still injecting personalization and history lookup hint", () => {
    const store = new MemoryStore(tempDir);
    store.upsertEntry({
      category: "fact",
      content: "不应在关闭长期记忆时被注入",
      scope: "global",
    });

    const config = {
      ...DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
      memory: {
        allowModelAutoSave: true,
        autoConsolidateOnIdle: false,
        enabled: false,
        referenceHistoryEnabled: true,
      },
      personalization: {
        ...DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization,
        baseStyle: "concise" as const,
        customInstructions: "回答尽量控制在 5 行以内",
        enabled: true,
        userNickname: "阿哲",
      },
    };
    store.saveConfiguration(config);

    const styleOnly = buildPersonalizationPrompt(config.personalization);
    expect(styleOnly).toContain("User Personalization & Response Style");
    expect(styleOnly).toContain("阿哲");
    expect(styleOnly).toContain("回答尽量控制在 5 行以内");

    const disabledPrompt = buildMemoryPrompt({
      companionId: null,
      configuration: config,
      latestUserContent: "测试问题",
      store,
    });
    expect(disabledPrompt.instructions).toContain("User Personalization & Response Style");
    expect(disabledPrompt.references).toBeNull();
    expect(disabledPrompt.instructions).toContain("read_agent_conversation");

    const enabledConfig = { ...config, memory: { ...config.memory, enabled: true } };
    const enabledPrompt = buildMemoryPrompt({
      companionId: null,
      configuration: enabledConfig,
      latestUserContent: "注入",
      store,
    });
    expect(enabledPrompt.instructions).toContain("## Long-Term Memory (Markdown Store)");
    expect(enabledPrompt.instructions).not.toContain("不应在关闭长期记忆时被注入");
    expect(enabledPrompt.references).toContain("不应在关闭长期记忆时被注入");
  });
});
