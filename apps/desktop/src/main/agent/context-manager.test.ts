import { describe, expect, it } from "vitest";

import { createLocalTurnSummary } from "./runtime-turn-summary.js";
import type { StoredContextMessage } from "../storage/agent-database.js";
import {
  buildManagedContext,
  createContextCompactionMessages,
  parseContextSummary,
  selectCompactionRetryBatch,
  normalizeModelFacingToolOutputs,
} from "./context-manager.js";

function message(
  sequence: number,
  role: StoredContextMessage["role"],
  content: string,
  overrides: Partial<StoredContextMessage> = {}
): StoredContextMessage {
  return {
    attachmentIds: [],
    content,
    role,
    runId: `run-${sequence}`,
    sequence,
    toolCallId: null,
    toolCalls: [],
    ...overrides
  };
}

function build(sourceMessages: StoredContextMessage[], threshold = 5_000) {
  return buildManagedContext({
    checkpoint: null,
    compressionMode: "tokens",
    compressionThresholdTokens: threshold,
    estimatedSystemTokens: 100,
    estimatedToolDefinitionTokens: 100,
    outputReserveTokens: 500,
    sourceMessages
  });
}

describe("context manager", () => {
  it("keeps delivery references without echoing a second copy of generated source into model context", () => {
    const displayRef = "artifact:00000000-0000-4000-8000-000000000001";
    const code = `<main>${"content".repeat(4000)}</main>`;
    const content = JSON.stringify({ ok: true, value: { displayRef, sourceRef: displayRef, presentation: { kind: "code", language: "html", html: code } } });
    const source = [{ ...message(1, "tool", content, { toolCallId: "preview" }), attachments: [] }];
    const normalized = normalizeModelFacingToolOutputs(source);
    expect(normalized[0]?.content).toContain(displayRef);
    expect(normalized[0]?.content).not.toContain(code);
    expect(normalized[0]?.content.length).toBeLessThan(400);
    expect(source[0]?.content).toBe(content);
    expect(normalizeModelFacingToolOutputs(normalized)).toEqual(normalized);
  });

  it("excludes legacy command waits from model history, recall and compaction while keeping other tool pairs", () => {
    const source = [
      message(1, "user", "检查命令结果"),
      message(2, "assistant", "", { toolCalls: [
        { id: "wait-id", name: "wait_for_commands", arguments: "{}" },
        { id: "read-id", name: "read_file", arguments: '{"path":"a.txt"}' },
      ] }),
      message(3, "tool", "DUPLICATE_WAIT_LOG", { toolCallId: "wait-id" }),
      message(4, "tool", "file contents", { toolCallId: "read-id" }),
    ];
    const plan = build(source);
    expect(JSON.stringify(plan.messages)).not.toContain("DUPLICATE_WAIT_LOG");
    expect(plan.messages.find(entry => entry.role === "assistant")?.toolCalls.map(call => call.name)).toEqual(["read_file"]);
    expect(plan.messages.find(entry => entry.toolCallId === "read-id")?.content).toBe("file contents");
    const compact = createContextCompactionMessages(null, source);
    expect(JSON.stringify(compact)).not.toContain("DUPLICATE_WAIT_LOG");
    const normalized = normalizeModelFacingToolOutputs(source.map(entry => ({ ...entry, attachments: [] })));
    expect(JSON.stringify(normalized)).not.toContain("wait_for_commands");
    const recalled = buildManagedContext({
      checkpoint: { conversationId: "conversation-id", coveredThroughSequence: 4,
        createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z", summary: "{}" },
      compressionMode: "tokens", compressionThresholdTokens: 5_000,
      estimatedSystemTokens: 100, estimatedToolDefinitionTokens: 100, outputReserveTokens: 500,
      sourceMessages: [...source, message(5, "user", "继续")], relevantMessages: [source[2]!],
    });
    expect(JSON.stringify(recalled.messages)).not.toContain("DUPLICATE_WAIT_LOG");
    expect(source[1]?.toolCalls).toHaveLength(2);
  });
  it("keeps re-readable image paths in local and model summaries without pixel data", () => {
    const readPath = "attachments/snapshot.png";
    const source = [{ ...message(1, "user", "查看图"), attachments: [{
      contextTokens: 20, data: "NO_PIXEL_DATA_IN_SUMMARY", id: "image", kind: "image" as const,
      mimeType: "image/png", name: "display.png", projectPath: null, readPath,
      readState: "full" as const, source: "upload" as const, truncated: false,
    }] }];
    expect(JSON.parse(createLocalTurnSummary(source))).toMatchObject({ artifactRefs: [readPath] });
    const history = createContextCompactionMessages(null, source)[1]!.content;
    expect(history).toContain(readPath);
    expect(history).not.toContain("NO_PIXEL_DATA_IN_SUMMARY");
  });

  it("counts attachment tokens separately and lets them trigger old-turn compaction", () => {
    const source = [1, 2, 3, 4].map((turn) => ({
      ...message(turn, "user", `第 ${turn} 轮`),
      attachments: [{
        content: `attachment ${turn}`,
        contextTokens: 2_500,
        id: `attachment-${turn}`,
        kind: "text" as const,
        mimeType: "text/plain",
        name: `notes-${turn}.txt`,
        projectPath: null,
        readState: "full" as const,
        source: "upload" as const,
        truncated: false
      }]
    }));

    const plan = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 6_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      sourceMessages: source
    });

    expect(plan.compactionCandidates.map((item) => item.sequence)).toEqual([1]);
    expect(plan.usage.estimatedAttachmentTokens).toBe(5_000);
    expect(plan.usage.estimatedInputTokens).toBeGreaterThanOrEqual(5_100);
    expect(plan.messages.flatMap((item) => item.attachments).map((item) => item.id))
      .toEqual(["attachment-3", "attachment-4"]);
  });

  it("prunes an old large tool result while preserving its call/result pair", () => {
    const largeOutput = `begin\n${"ordinary output\n".repeat(1_500)}ERROR failed build\nend`;
    const source = [
      message(1, "user", "第一轮"),
      message(2, "assistant", "", {
        toolCalls: [{ arguments: "{}", id: "call-old", name: "run_command" }]
      }),
      message(3, "tool", largeOutput, { toolCallId: "call-old" }),
      message(4, "user", "第二轮"),
      message(5, "assistant", "第二轮完成"),
      message(6, "user", "第三轮")
    ];

    const plan = build(source);
    const toolResult = plan.messages.find((item) => item.role === "tool");
    const toolCall = plan.messages.find((item) => item.toolCalls.length > 0);

    expect(toolCall?.toolCalls[0]?.id).toBe("call-old");
    expect(toolResult?.toolCallId).toBe("call-old");
    expect(toolResult?.content).toContain("Tool output pruned");
    expect(toolResult?.content).toContain("ERROR failed build");
    expect(toolResult?.content.length).toBeLessThan(largeOutput.length);
    expect(plan.compactionCandidates).toEqual([]);
  });

  it("keeps large tool results bounded even before conversation compaction is needed", () => {
    const largeOutput = `begin\n${"ordinary output\n".repeat(1_500)}ERROR failed build\nend`;
    const plan = build([
      message(1, "user", "运行构建"),
      message(2, "assistant", "", {
        toolCalls: [{ arguments: "{}", id: "call-current", name: "run_command" }],
      }),
      message(3, "tool", largeOutput, { toolCallId: "call-current" }),
    ], 100_000);

    const toolResult = plan.messages.find((item) => item.role === "tool");
    expect(toolResult?.content).toContain("Tool output pruned");
    expect(toolResult?.content).toContain("ERROR failed build");
    expect(toolResult?.content.length).toBeLessThan(largeOutput.length);
    expect(plan.compactionCandidates).toEqual([]);
  });

  it("offers only complete old turns for compaction and protects the latest two", () => {
    const source = [1, 2, 3, 4].flatMap((turn) => [
      message(turn * 10, "user", `第${turn}轮-${"x".repeat(8_000)}`, { runId: `run-${turn}` }),
      message(turn * 10 + 1, "assistant", `第${turn}轮完成`, { runId: `run-${turn}` })
    ]);

    const plan = build(source, 6_000);

    expect(plan.compactionCandidates.map((item) => item.runId)).toEqual([
      "run-1",
      "run-1"
    ]);
    expect(plan.compactionCandidates.some((item) => item.runId === "run-3")).toBe(false);
    expect(plan.compactionCandidates.some((item) => item.runId === "run-4")).toBe(false);
    expect(plan.messages.some((item) => item.content.startsWith("第3轮-"))).toBe(true);
    expect(plan.messages.some((item) => item.content.startsWith("第4轮-"))).toBe(true);
    expect(plan.messages.some((item) => item.content.startsWith("第1轮-"))).toBe(false);
  });

  it("can compact completed tool iterations inside one long-running user turn", () => {
    const source = [
      message(1, "user", "持续完成这个任务", { runId: "run-long" }),
      message(2, "assistant", "", {
        runId: "run-long",
        toolCalls: [{ arguments: "{}", id: "call-1", name: "read_file" }],
      }),
      message(3, "tool", "a".repeat(8_000), { runId: "run-long", toolCallId: "call-1" }),
      message(4, "assistant", "", {
        runId: "run-long",
        toolCalls: [{ arguments: "{}", id: "call-2", name: "read_file" }],
      }),
      message(5, "tool", "b".repeat(8_000), { runId: "run-long", toolCallId: "call-2" }),
      message(6, "assistant", "", {
        runId: "run-long",
        toolCalls: [{ arguments: "{}", id: "call-3", name: "read_file" }],
      }),
      message(7, "tool", "c".repeat(8_000), { runId: "run-long", toolCallId: "call-3" }),
    ];

    const plan = build(source, 5_000);

    // The summary input budget fits the first complete iteration, not both.
    expect(plan.compactionCandidates.map((item) => item.sequence)).toEqual([1, 2, 3]);
    expect(plan.compactionCandidates.some((item) => item.toolCallId === "call-3")).toBe(false);
  });

  it("retries a large single-run summary with fewer complete tool iterations", () => {
    const source = [message(1, "user", "任务要求", { runId: "long-run" })];
    for (let index = 0; index < 4; index += 1) {
      source.push(
        message(2 + index * 2, "assistant", "", {
          runId: "long-run", toolCalls: [{ id: `call-${index}`, name: "read_file", arguments: "{}" }],
        }),
        message(3 + index * 2, "tool", "evidence", { runId: "long-run", toolCallId: `call-${index}` }),
      );
    }
    const retry = selectCompactionRetryBatch(source);
    expect(retry.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(retry.filter((item) => item.role === "tool").map((item) => item.toolCallId))
      .toEqual(retry.flatMap((item) => item.toolCalls.map((call) => call.id)));
  });

  it("offers eligible old turns for an explicit compaction below the automatic threshold", () => {
    const source = [1, 2, 3].flatMap((turn) => [
      message(turn * 10, "user", `第${turn}轮`, { runId: `run-${turn}` }),
      message(turn * 10 + 1, "assistant", `第${turn}轮完成`, { runId: `run-${turn}` }),
    ]);

    const plan = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 100_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      forceCompaction: true,
      outputReserveTokens: 500,
      sourceMessages: source,
    });

    expect(plan.compactionCandidates.map((item) => item.runId)).toEqual(["run-1", "run-1"]);
    expect(plan.compactionCandidates.some((item) => item.runId === "run-2")).toBe(false);
    expect(plan.compactionCandidates.some((item) => item.runId === "run-3")).toBe(false);
  });

  it("deduplicates only identical old tool text within each compaction batch", () => {
    const text = "ABC".repeat(450);
    const history = [
      message(1, "user", text),
      message(2, "tool", text, { toolCallId: "first" }),
      message(3, "tool", text, { toolCallId: "repeat" }),
      message(4, "tool", text + "changed", { toolCallId: "different" }),
    ];
    const result = createContextCompactionMessages(null, history)[1]!.content;
    expect(result).toContain("Same tool text as sequence 2");
    expect(result).toContain('"toolCallId":"repeat"');
    expect(result).toContain(text + "changed");
    expect(result.split(text)).toHaveLength(4);
    expect(history[2]?.content).toBe(text);
    expect(createContextCompactionMessages(null, history.slice(2))[1]!.content).not.toContain("Same tool text");
  });

  it("keeps final answers while bounding tool output sent to the compaction model", () => {
    const request = createContextCompactionMessages(null, [
      message(1, "user", "检查构建失败原因", { runId: "run-1" }),
      message(2, "assistant", "", {
        runId: "run-1",
        toolCalls: [{ arguments: "{}", id: "call-1", name: "run_command" }],
      }),
      message(3, "tool", `output-start\n${"noise\n".repeat(1_000)}ERROR build failed\noutput-end`, {
        runId: "run-1",
        toolCallId: "call-1",
      }),
      message(4, "assistant", "构建失败是由缺少依赖造成的。", { runId: "run-1" }),
    ]);
    const serializedHistory = request[1]?.content ?? "";

    expect(serializedHistory).toContain("构建失败是由缺少依赖造成的。");
    expect(serializedHistory).toContain("ERROR build failed");
    expect(serializedHistory).toContain("Tool output shortened for context compaction");
    expect(serializedHistory).not.toContain("noise\n".repeat(900));
  });

  it("retries compaction with a smaller complete-turn prefix", () => {
    const messages = [
      message(1, "user", "第一轮", { runId: "run-1" }),
      message(2, "assistant", "第一轮回答", { runId: "run-1" }),
      message(3, "user", "第一轮插队补充", { runId: "run-1" }),
      message(4, "assistant", "第一轮补充回答", { runId: "run-1" }),
      message(5, "user", "第二轮", { runId: "run-2" }),
      message(6, "assistant", "第二轮回答", { runId: "run-2" }),
      message(7, "user", "第三轮", { runId: "run-3" }),
      message(8, "assistant", "第三轮回答", { runId: "run-3" }),
    ];

    expect(selectCompactionRetryBatch(messages).map((item) => item.sequence))
      .toEqual([1, 2, 3, 4, 5, 6]);
    expect(selectCompactionRetryBatch(messages.slice(0, 2))).toEqual([]);
  });

  it("replaces covered source messages with the persisted checkpoint", () => {
    const source = [
      message(1, "user", "旧问题"),
      message(2, "assistant", "旧回答"),
      message(3, "user", "当前问题")
    ];
    const plan = buildManagedContext({
      checkpoint: {
        conversationId: "conversation-id",
        coveredThroughSequence: 2,
        createdAt: "2026-08-16T00:00:00.000Z",
        summary: JSON.stringify({ goals: ["保留旧目标"] }),
        updatedAt: "2026-08-16T00:00:00.000Z"
      },
      compressionMode: "tokens",
      compressionThresholdTokens: 10_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      sourceMessages: source
    });

    expect(plan.messages[0]?.role).toBe("system");
    expect(plan.messages[0]?.content).toContain("保留旧目标");
    expect(plan.messages.some((item) => item.content === "旧问题")).toBe(false);
    expect(plan.messages.some((item) => item.content === "当前问题")).toBe(true);
    expect(plan.usage.omittedMessageCount).toBe(2);
  });

  it("places keyword-retrieved history before the newest user turn", () => {
    const source = [
      message(1, "user", "上一轮问题"),
      message(2, "assistant", "上一轮回答"),
      message(3, "user", "当前问题"),
    ];
    const plan = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 10_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      relevantMessages: [
        message(10, "user", "历史上讨论过登录页表单校验"),
        message(11, "assistant", "当时决定复用现有校验组件"),
      ],
      sourceMessages: source,
    });

    expect(plan.messages.slice(0, 2).map((item) => item.content)).toEqual([
      "上一轮问题",
      "上一轮回答",
    ]);
    const related = plan.messages.at(-2);
    expect(related?.role).toBe("system");
    expect(related?.content).toContain("Relevant history");
    expect(related?.content).toContain("登录页表单校验");
    expect(related?.content).toContain("复用现有校验组件");
    expect(plan.messages.at(-1)?.content).toBe("当前问题");
    expect(plan.usage.estimatedReferenceTokens).toBeGreaterThan(0);
  });

  it("reserves Skill capacity before selecting historical turns", () => {
    const source = [1, 2, 3].flatMap((turn) => [
      message(turn * 10, "user", `第${turn}轮-${"x".repeat(2_000)}`),
      message(turn * 10 + 1, "assistant", `第${turn}轮完成`),
    ]);
    const withoutSkillReservation = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 4_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      sourceMessages: source,
    });
    const withSkillReservation = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 4_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      reservedSkillTokens: 2_500,
      sourceMessages: source,
    });

    expect(withSkillReservation.usage.estimatedSystemTokens)
      .toBe(withoutSkillReservation.usage.estimatedSystemTokens + 2_500);
    expect(withSkillReservation.usage.skillReserveTokens).toBe(2_500);
    expect(withSkillReservation.messages.length)
      .toBeLessThan(withoutSkillReservation.messages.length);
  });

  it("reserves mutable task-list capacity before selecting historical turns", () => {
    const source = [1, 2, 3].flatMap((turn) => [
      message(turn * 10, "user", `第${turn}轮-${"x".repeat(2_000)}`),
      message(turn * 10 + 1, "assistant", `第${turn}轮完成`),
    ]);
    const withoutTaskListReservation = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 4_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      sourceMessages: source,
    });
    const withTaskListReservation = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 4_000,
      estimatedSystemTokens: 100,
      estimatedToolDefinitionTokens: 100,
      outputReserveTokens: 500,
      reservedTaskListTokens: 2_500,
      sourceMessages: source,
    });

    expect(withTaskListReservation.usage.estimatedSystemTokens)
      .toBe(withoutTaskListReservation.usage.estimatedSystemTokens + 2_500);
    expect(withTaskListReservation.usage.estimatedTaskListTokens).toBe(2_500);
    expect(withTaskListReservation.messages.length)
      .toBeLessThan(withoutTaskListReservation.messages.length);
  });

  it("accepts fenced structured summaries and rejects incomplete ones", () => {
    const complete = {
      artifactRefs: [],
      commands: ["pnpm test"],
      constraints: [],
      decisions: [],
      errors: [],
      filesChanged: [],
      filesRead: [],
      goals: ["完成上下文管理"],
      pendingWork: [],
      rejectedApproaches: [],
      requirements: [],
      taskStatus: [],
      testResults: ["tests passed"]
    };

    expect(parseContextSummary(`\`\`\`json\n${JSON.stringify(complete)}\n\`\`\``))
      .toBe(JSON.stringify(complete));
    expect(() => parseContextSummary(JSON.stringify({ goals: [] }))).toThrow();
  });
});

it("retains the most recent corrections when too many historical messages match", () => {
  const plan = buildManagedContext({
    checkpoint: null, compressionMode: "tokens", compressionThresholdTokens: 10000,
    estimatedSystemTokens: 50, estimatedToolDefinitionTokens: 50, outputReserveTokens: 100,
    relevantMessages: Array.from({ length: 24 }, (_, i) => message(i+1, "user", "版本-" + (100 + i))),
    sourceMessages: [message(25, "user", "哪个版本？")],
  });
  expect(plan.messages.at(-2)?.content).toContain("版本-123");
});
