import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ToolOutputStore } from "../storage/tool-output-store.js";
import { READ_TOOL_OUTPUT_TOOL_NAME, ToolOutputTool } from "./tool-output-tool.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

describe("ToolOutputTool", () => {
  it("reads ranges, tails, and queries without error and declares parallel read policy", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-tool-output-tool-"));
    temporaryDirectories.push(root);
    const store = new ToolOutputStore(root);
    const tool = new ToolOutputTool(store);
    const conversationId = randomUUID();
    const meta = store.saveText({
      conversationId,
      content: ["boot ok", "step 1", "ERROR build broke at line 3", "trailing info"].join("\n"),
      key: "call-1",
    });

    expect(tool.getDefinitions()[0]?.name).toBe(READ_TOOL_OUTPUT_TOOL_NAME);
    expect(tool.getExecutionPolicy()).toEqual({ group: "read", kind: "parallel" });

    const range = await tool.execute(conversationId, JSON.stringify({
      lineCount: 2,
      outputId: meta.outputId,
      startLine: 1,
    }));
    expect(range.isError).toBe(false);
    expect(JSON.parse(range.content)).toMatchObject({
      ok: true,
      value: { endLine: 2, nextStartLine: 3, startLine: 1 },
    });

    const searched = await tool.execute(conversationId, JSON.stringify({
      contextLines: 0,
      outputId: meta.outputId,
      query: "ERROR",
    }));
    expect(searched.isError).toBe(false);
    expect(searched.content).toContain("L3: ERROR build broke at line 3");

    const tailed = await tool.execute(conversationId, JSON.stringify({
      outputId: meta.outputId,
      tailLines: 1,
    }));
    expect(tailed.isError).toBe(false);
    expect(tailed.content).toContain("L4: trailing info");
  });

  it("returns structured validation/not-found errors without throwing", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-tool-output-err-"));
    temporaryDirectories.push(root);
    const tool = new ToolOutputTool(new ToolOutputStore(root));
    const conversationId = randomUUID();

    const missing = await tool.execute(conversationId, JSON.stringify({ outputId: "unknown_123456" }));
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain("ARTIFACT_NOT_FOUND");

    const badArgs = await tool.execute(conversationId, JSON.stringify({ outputId: "valid", unexpected: true }));
    expect(badArgs.isError).toBe(true);
  });
});
