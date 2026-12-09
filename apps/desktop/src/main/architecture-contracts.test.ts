import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const modelSources = [
  "model/model-adapter-registry.ts",
  "model/model-credential-store.ts",
  "model/langchain-model-adapter.ts",
];

describe("desktop architecture contracts", () => {
  it("keeps model modules independent from runtime, storage, and tool orchestration", async () => {
    const sources = await Promise.all(
      modelSources.map(async (relativePath) => ({
        relativePath,
        source: await readFile(path.resolve("src/main", relativePath), "utf8"),
      })),
    );
    const coreModelContracts = await readFile(
      path.resolve("../../packages/core/src/model/model-contracts.ts"),
      "utf8",
    );

    for (const { relativePath, source } of sources) {
      expect(source, relativePath).not.toMatch(/from ["']\.\.\/(?:storage|agent|tools|tasks)\//);
    }
    expect(coreModelContracts).not.toMatch(/from ["'](?:\.\.\/(?:storage|agent|tools|tasks)\/|electron["'])/);
  });

  it("keeps one explicit registry entry for each supported API format", async () => {
    const source = await readFile(
      path.resolve("src/main/model/model-adapter-registry.ts"),
      "utf8",
    );
    const formats = [
      "openai-chat-completions",
      "openai-responses",
      "anthropic-messages",
      "google-gemini",
    ];

    expect(formats.filter((format) => source.includes(`"${format}"`))).toHaveLength(4);
  });

  it("covers all backend agent and project tools in TOOL_DISPLAY_CATALOG", async () => {
    const { TOOL_DISPLAY_CATALOG, agentPermissionToolSchema } = await import("@agent/protocol");
    const [scopeSource, contractsSource] = await Promise.all([
      readFile(path.resolve("src/main/agent/agent-tool-scope.ts"), "utf8"),
      readFile(path.resolve("src/main/tools/project/contracts.ts"), "utf8"),
    ]);
    const declaredTools = new Set<string>(agentPermissionToolSchema.options);
    const extractArrayTools = (src: string) => {
      for (const match of src.matchAll(/"([a-z]+_[a-z0-9_]+)"/g)) {
        const token = match[1]!;
        if ([
          "quick_coordinator", "team_coordinator", "team_lead", "team_member",
          "approved_action", "line_range", "text_plain",
        ].includes(token)) continue;
        declaredTools.add(token);
      }
    };
    extractArrayTools(scopeSource);
    extractArrayTools(contractsSource);
    const missing = [...declaredTools].filter((name) => !Object.hasOwn(TOOL_DISPLAY_CATALOG, name));
    expect(missing).toEqual([]);
  });
});
