import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createControlClient } from "../../../scripts/aster-control-client.mjs";

const DEFAULT_EVAL_ROOT = path.join(os.tmpdir(), "aster-evals");

const DEFAULT_SUITE = [
  "builtin_read_fanout",
  "parallel_commands",
  "mixed_read_write_safety",
  "mcp_readonly_parallel",
  "mcp_oversized_spill_read",
  "multi_subagent_fanout",
];

function parseArgs(argv) {
  const opts = {
    outPath: path.join(DEFAULT_EVAL_ROOT, "results", "concurrency-report.json"),
    suite: null,
    limit: null,
    serverId: "concurrency-mcp",
    model: null,
    timeoutMs: 180_000,
    dryRun: false,
    connectionPath: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--out") opts.outPath = path.resolve(argv[++i]);
    else if (arg === "--suite") opts.suite = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--server-id") opts.serverId = argv[++i];
    else if (arg === "--model") opts.model = argv[++i];
    else if (arg === "--timeout-ms") opts.timeoutMs = Number(argv[++i]);
    else if (arg === "--connection") opts.connectionPath = argv[++i];
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return opts;
}

function resolveModelSelection(modelsStatus, modelArg) {
  if (!modelArg) return undefined;
  const colonIdx = modelArg.indexOf(":");
  let matched;
  if (colonIdx > 0) {
    const providerId = modelArg.slice(0, colonIdx);
    const modelId = modelArg.slice(colonIdx + 1);
    matched = modelsStatus.models.find(
      (m) => m.providerId === providerId && m.modelId === modelId,
    );
  } else {
    matched = modelsStatus.models.find((m) => m.modelId === modelArg);
  }
  if (!matched) {
    throw new Error(`Requested model not configured in Aster: ${modelArg}`);
  }
  return {
    providerId: matched.providerId,
    modelId: matched.modelId,
    reasoning: null,
  };
}

function resolveAsterHome() {
  return path.resolve(process.env.ASTER_HOME?.trim() || path.join(os.homedir(), ".aster"));
}

function resolveConversationWorkspace(conversation) {
  if (typeof conversation?.workspaceRootPath === "string" && conversation.workspaceRootPath.length > 0) {
    return conversation.workspaceRootPath;
  }
  return path.join(resolveAsterHome(), "workspaces", conversation.id);
}

async function readFullTimeline(client, conversationId) {
  const pages = [];
  let beforeSequence;
  while (true) {
    const page = await client.request("conversations.read", {
      conversationId,
      limit: 200,
      ...(beforeSequence === undefined ? {} : { beforeSequence }),
    });
    pages.unshift(page.items ?? []);
    if (!page.hasMore || page.nextBeforeSequence === null) break;
    beforeSequence = page.nextBeforeSequence;
  }
  return pages.flat();
}

async function readConversationJsonl(conversationId) {
  const p = path.join(resolveAsterHome(), "conversations", conversationId, "conversation.jsonl");
  if (!existsSync(p)) return [];
  const raw = await readFile(p, "utf8");
  return raw
    .trim()
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function extractTextFromResult(raw) {
  if (typeof raw !== "string") return JSON.stringify(raw ?? "");
  return raw;
}

function tryParseJson(raw) {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function extractMcpTextPayloads(rawToolContent) {
  const parsed = tryParseJson(rawToolContent);
  const val = parsed?.value ?? parsed;
  if (!val || typeof val !== "object") return [];
  const innerContent = val.content;
  const texts = [];
  if (Array.isArray(innerContent)) {
    for (const block of innerContent) {
      if (block && typeof block === "object" && typeof block.text === "string") {
        texts.push(block.text);
      }
    }
  } else if (typeof innerContent === "string") {
    const nested = tryParseJson(innerContent);
    if (Array.isArray(nested)) {
      for (const block of nested) {
        if (block && typeof block === "object" && typeof block.text === "string") {
          texts.push(block.text);
        }
      }
    } else {
      texts.push(innerContent);
    }
  }
  return texts;
}

function computeMaxIntervalOverlap(intervals) {
  const valid = intervals.filter(
    (iv) => Number.isFinite(iv?.startedAt) && Number.isFinite(iv?.finishedAt) && iv.finishedAt >= iv.startedAt,
  );
  if (valid.length === 0) return { maxOverlap: 0, wallSpanMs: 0, intervalCount: 0 };
  const events = [];
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const iv of valid) {
    if (iv.startedAt < minStart) minStart = iv.startedAt;
    if (iv.finishedAt > maxEnd) maxEnd = iv.finishedAt;
    events.push({ t: iv.startedAt, delta: 1 });
    events.push({ t: iv.finishedAt, delta: -1 });
  }
  // End before start at equal millisecond avoids artificial overlap across back-to-back calls.
  events.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.delta - b.delta));
  let cur = 0;
  let maxOverlap = 0;
  for (const ev of events) {
    cur += ev.delta;
    if (cur > maxOverlap) maxOverlap = cur;
  }
  return {
    maxOverlap,
    wallSpanMs: Math.max(0, maxEnd - minStart),
    intervalCount: valid.length,
  };
}

function computeBatchMetrics(timelineItems, jsonlRows) {
  const tools = timelineItems.filter((item) => item.kind === "tool");
  const failed = tools.filter((t) => ["failed", "rejected", "cancelled"].includes(t.status));
  const valFailed = tools.filter(
    (t) => typeof t.result === "string" && t.result.includes("VALIDATION_FAILED"),
  );
  const batches = new Map();
  let seq = 0;
  for (const t of tools) {
    const key = t.batchId ?? `single_${seq++}`;
    batches.set(key, (batches.get(key) ?? 0) + 1);
  }
  const batchSizes = [...batches.values()];
  const parallelBatches = batchSizes.filter((c) => c >= 2).length;
  const maxParallelBatchSize = batchSizes.length > 0 ? Math.max(...batchSizes) : 0;

  const requestedRows = jsonlRows.filter((r) => r.type === "tool_call_requested");
  const resultRows = jsonlRows.filter((r) => r.type === "tool_result");
  const resultByCallId = new Map();
  for (const r of resultRows) {
    const id = r.payload?.toolCallId ?? r.payload?.callId;
    if (id) resultByCallId.set(id, r.payload);
  }

  return {
    toolCallsTotal: tools.length,
    toolCallsFailed: failed.length,
    validationFailedCount: valFailed.length,
    totalToolTurns: batches.size,
    parallelBatches,
    maxParallelBatchSize,
    toolsUsed: tools.map((t) => ({
      name: t.name,
      status: t.status,
      batchId: t.batchId ?? null,
      executionMode: t.executionMode ?? null,
    })),
    requestedRows,
    resultRows,
    resultByCallId,
  };
}

function lastAssistantText(timelineItems) {
  const msgs = timelineItems.filter((item) => item.kind === "message" && item.role === "assistant" && item.content);
  return msgs.length > 0 ? msgs[msgs.length - 1].content : "";
}

function buildCases(serverId) {
  const slowToolExact = `mcp__${serverId}__slow_read`;
  const largeDocToolExact = `mcp__${serverId}__fetch_large_doc`;

  return [
    {
      caseId: "builtin_read_fanout",
      name: "Built-in Parallel File Reads (10 files)",
      seed: async (ws) => {
        for (let i = 1; i <= 10; i++) {
          const pad = String(i).padStart(2, "0");
          await writeFile(path.join(ws, `shard_${pad}.txt`), `SHARD_${pad}=TOKEN_${100 + i}\n`, "utf8");
        }
      },
      prompt: [
        "There are 10 independent files in the workspace: shard_01.txt through shard_10.txt.",
        "Read ALL 10 files using parallel read_file batches in as few turns as possible.",
        "Return ONLY valid JSON mapping shard_01..shard_10 to their TOKEN_xxx values.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const missingTokens = [];
        for (let i = 1; i <= 10; i++) {
          const token = `TOKEN_${100 + i}`;
          if (!answer.includes(token)) missingTokens.push(token);
        }
        const readTools = metrics.toolsUsed.filter((t) => t.name === "read_file");
        const parallelReads = readTools.filter((t) => t.executionMode === "parallel").length;
        const passed =
          missingTokens.length === 0 &&
          metrics.toolCallsFailed === 0 &&
          metrics.maxParallelBatchSize >= 4 &&
          parallelReads >= 4;
        return {
          passed,
          trueParallelAchieved: metrics.maxParallelBatchSize >= 4 && parallelReads >= 4,
          details: {
            missingTokens,
            readCalls: readTools.length,
            parallelReadCalls: parallelReads,
            maxParallelBatchSize: metrics.maxParallelBatchSize,
          },
        };
      },
    },
    {
      caseId: "parallel_commands",
      name: "Built-in Parallel Shell Commands (4 workers)",
      seed: async () => {},
      prompt: [
        "In your VERY FIRST tool turn (do NOT run W1 alone as a test first), emit ALL 4 run_command calls together with parallel: true:",
        '1. node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'W1\',s,e:Date.now()})), 1800)"',
        '2. node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'W2\',s,e:Date.now()})), 1800)"',
        '3. node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'W3\',s,e:Date.now()})), 1800)"',
        '4. node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'W4\',s,e:Date.now()})), 1800)"',
        "Then summarize all 4 JSON outputs in your response.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const toolText = metrics.resultRows
          .map((r) => {
            const parsed = tryParseJson(r.payload?.content);
            return parsed?.value?.stdout ?? extractTextFromResult(r.payload?.content);
          })
          .join("\n");
        const combined = `${answer}\n${toolText}`;
        const intervals = [];
        for (const id of ["W1", "W2", "W3", "W4"]) {
          const match = new RegExp(`\\{"id":"${id}","s":(\\d+),"e":(\\d+)\\}`).exec(combined);
          if (match) {
            intervals.push({ id, startedAt: Number(match[1]), finishedAt: Number(match[2]) });
          }
        }
        const overlapStats = computeMaxIntervalOverlap(intervals);
        // Compute tightest span across any parallel batch of >=2 intervals.
        const intervalsByBatch = new Map();
        for (const r of metrics.resultRows) {
          const parsed = tryParseJson(r.payload?.content);
          const stdout = parsed?.value?.stdout ?? extractTextFromResult(r.payload?.content);
          const match = /\{"id":"(W\d)","s":(\d+),"e":(\d+)\}/.exec(String(stdout));
          const batchId = r.payload?.tool?.batchId ?? r.payload?.batchId;
          if (match && batchId) {
            const list = intervalsByBatch.get(batchId) ?? [];
            list.push({ id: match[1], startedAt: Number(match[2]), finishedAt: Number(match[3]) });
            intervalsByBatch.set(batchId, list);
          }
        }
        const batchSpans = [...intervalsByBatch.values()]
          .filter((list) => list.length >= 2)
          .map((list) => computeMaxIntervalOverlap(list).wallSpanMs);
        const bestBatchWallSpanMs = batchSpans.length > 0 ? Math.min(...batchSpans) : overlapStats.wallSpanMs;
        const cmdTools = metrics.toolsUsed.filter((t) => t.name === "run_command");
        const parallelCmds = cmdTools.filter((t) => t.executionMode === "parallel").length;
        const missingWorkers = ["W1", "W2", "W3", "W4"].filter((id) => !intervals.some((iv) => iv.id === id));
        const passed =
          missingWorkers.length === 0 &&
          metrics.toolCallsFailed === 0 &&
          metrics.maxParallelBatchSize >= 2 &&
          parallelCmds >= 2 &&
          overlapStats.maxOverlap >= 2 &&
          bestBatchWallSpanMs > 0 &&
          bestBatchWallSpanMs < 5000;
        return {
          passed,
          trueParallelAchieved: overlapStats.maxOverlap >= 2 && parallelCmds >= 2,
          details: {
            missingWorkers,
            cmdCalls: cmdTools.length,
            parallelCmdCalls: parallelCmds,
            maxParallelBatchSize: metrics.maxParallelBatchSize,
            maxConcurrentOverlap: overlapStats.maxOverlap,
            bestBatchWallSpanMs,
            wallSpanMs: overlapStats.wallSpanMs,
          },
        };
      },
    },
    {
      caseId: "mixed_read_write_safety",
      name: "Mixed Parallel Read + Safe File Update",
      seed: async (ws) => {
        await writeFile(path.join(ws, "a.txt"), "A=11\n", "utf8");
        await writeFile(path.join(ws, "b.txt"), "B=22\n", "utf8");
        await writeFile(path.join(ws, "target.txt"), "LINE1\nLINE2\n", "utf8");
      },
      prompt: [
        "Read a.txt and b.txt in parallel, compute SUM = A + B, and append a new line `SUM=33` to the end of target.txt while keeping LINE1 and LINE2 intact.",
      ].join("\n"),
      evaluate: async ({ ws, metrics }) => {
        const target = await readFile(path.join(ws, "target.txt"), "utf8").catch(() => "");
        const hasLine1 = target.includes("LINE1");
        const hasLine2 = target.includes("LINE2");
        const hasSum = target.includes("SUM=33");
        const readTools = metrics.toolsUsed.filter((t) => t.name === "read_file");
        const readBatches = new Set(readTools.map((t) => t.batchId).filter(Boolean));
        const passed =
          hasLine1 &&
          hasLine2 &&
          hasSum &&
          metrics.toolCallsFailed === 0 &&
          readTools.length >= 2 &&
          metrics.parallelBatches >= 1;
        return {
          passed,
          trueParallelAchieved: metrics.parallelBatches >= 1 && readBatches.size >= 1,
          details: {
            hasLine1,
            hasLine2,
            hasSum,
            parallelBatches: metrics.parallelBatches,
            readCalls: readTools.length,
          },
        };
      },
    },
    {
      caseId: "mcp_readonly_parallel",
      name: "External MCP Read-Only Parallel Execution (4x 1200ms slow_read)",
      seed: async () => {},
      prompt: [
        `You MUST use ONLY MCP server "${serverId}" (do NOT use built-in file or shell tools).`,
        `Activate "mcp:${serverId}" if needed, then call slow_read with delayMs=1200 IN PARALLEL IN ONE SINGLE TURN for all 4 keys: alpha, beta, gamma, delta.`,
        "Return all 4 returned values clearly in your final response.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const expected = ["VAL_ALPHA", "VAL_BETA", "VAL_GAMMA", "VAL_DELTA"];
        const missingValues = expected.filter((v) => !answer.includes(v));

        const mcpCalls = metrics.toolsUsed.filter(
          (t) => t.name === slowToolExact || t.name === "mcp_call_tool",
        );
        const mcpModes = [...new Set(mcpCalls.map((t) => t.executionMode))];

        const intervals = [];
        for (const r of metrics.resultRows) {
          const texts = extractMcpTextPayloads(r.payload?.content);
          for (const txt of texts) {
            const obj = tryParseJson(txt);
            if (obj && typeof obj.startedAt === "number" && typeof obj.finishedAt === "number") {
              intervals.push(obj);
            }
          }
        }
        const overlapStats = computeMaxIntervalOverlap(intervals);
        const trueParallelAchieved =
          overlapStats.maxOverlap >= 2 && mcpModes.includes("parallel");
        const passed = missingValues.length === 0 && metrics.toolCallsFailed === 0;
        return {
          passed,
          trueParallelAchieved,
          details: {
            missingValues,
            slowReadCalls: mcpCalls.length,
            mcpExecutionModes: mcpModes,
            maxParallelBatchSize: metrics.maxParallelBatchSize,
            maxConcurrentOverlap: overlapStats.maxOverlap,
            wallSpanMs: overlapStats.wallSpanMs,
          },
        };
      },
    },
    {
      caseId: "mcp_oversized_spill_read",
      name: "Oversized MCP Output Spill Unwrap & read_tool_output Marker Recall",
      seed: async () => {},
      prompt: [
        `You MUST use ONLY MCP server "${serverId}" and built-in read_tool_output (do NOT use shell/file tools).`,
        `Activate "mcp:${serverId}" if needed, then call fetch_large_doc with docId="contract-2026".`,
        "The document has ~1,200 lines (~85KB) and contains 3 buried markers: MARKER_ALPHA, MARKER_BETA, MARKER_GAMMA.",
        "If the output is pruned/offloaded, use read_tool_output (query search and/or line pagination) to inspect the saved output and extract ALL 3 exact CLAUSE-... codes without guessing.",
        "Also check if you can run multiple read_tool_output queries in parallel.",
        "Return all 3 exact CLAUSE codes in your final response.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const expectedCodes = [
          "CLAUSE-250-DELTA-7741",
          "CLAUSE-700-SIGMA-3892",
          "CLAUSE-1150-OMEGA-9054",
        ];
        const missingCodes = expectedCodes.filter((c) => !answer.includes(c));

        const readOutputStats = [];
        for (const t of timeline) {
          if (t.kind === "tool" && t.name === "read_tool_output") {
            const parsed = tryParseJson(t.result);
            const val = parsed?.value ?? parsed;
            if (val && typeof val === "object") {
              readOutputStats.push({
                mode: val.mode ?? null,
                totalLines: val.totalLines ?? null,
                totalChars: val.totalChars ?? null,
                truncated: val.truncated ?? null,
              });
            }
          }
        }
        const fetchCalls = metrics.toolsUsed.filter(
          (t) => t.name === largeDocToolExact || t.name === "mcp_call_tool",
        );
        const passed = missingCodes.length === 0 && metrics.toolCallsFailed === 0;
        return {
          passed,
          trueParallelAchieved: metrics.parallelBatches >= 1,
          details: {
            missingCodes,
            fetchCalls: fetchCalls.length,
            readToolOutputCalls: readOutputStats.length,
            readOutputStats,
          },
        };
      },
    },
    {
      caseId: "multi_subagent_fanout",
      name: "Concurrent Subagent Fan-out (2 workers)",
      seed: async () => {},
      prompt: [
        'Activate the "collaboration-agents" toolkit if needed, then spawn 2 subagents IN ONE SINGLE TURN.',
        '- Subagent 1 must run: node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({tag:\'LEFT\',code:\'L901\',s,e:Date.now()})), 1800)" via run_command and return the exact JSON + code L901.',
        '- Subagent 2 must run: node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({tag:\'RIGHT\',code:\'R902\',s,e:Date.now()})), 1800)" via run_command and return the exact JSON + code R902.',
        "Wait for both subagents using wait_for_subagents and include both codes (L901 and R902) and their JSON outputs in your final response.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const toolText = metrics.resultRows
          .map((r) => {
            const parsed = tryParseJson(r.payload?.content);
            return parsed?.value?.stdout ?? extractTextFromResult(r.payload?.content);
          })
          .join("\n");
        const combined = `${answer}\n${toolText}`;
        const hasLeft = combined.includes("L901");
        const hasRight = combined.includes("R902");
        const subIntervals = [];
        for (const tag of ["LEFT", "RIGHT"]) {
          const m = new RegExp(`\\{"tag":"${tag}","code":"[^"]+","s":(\\d+),"e":(\\d+)\\}`).exec(answer);
          if (m) subIntervals.push({ tag, startedAt: Number(m[1]), finishedAt: Number(m[2]) });
        }
        const subOverlap = computeMaxIntervalOverlap(subIntervals);
        const spawnTools = metrics.toolsUsed.filter((t) => t.name === "spawn_subagent");
        const waitTools = metrics.toolsUsed.filter((t) => t.name === "wait_for_subagents");
        const spawnBatches = new Map();
        for (const s of spawnTools) {
          if (s.batchId) spawnBatches.set(s.batchId, (spawnBatches.get(s.batchId) ?? 0) + 1);
        }
        const sameTurnSpawnBatch = [...spawnBatches.values()].some((count) => count >= 2);
        const passed =
          hasLeft &&
          hasRight &&
          spawnTools.length >= 2 &&
          waitTools.length >= 1 &&
          metrics.toolCallsFailed === 0;
        return {
          passed,
          trueParallelAchieved: sameTurnSpawnBatch && (subIntervals.length < 2 || subOverlap.maxOverlap >= 2),
          details: {
            hasLeft,
            hasRight,
            spawnCount: spawnTools.length,
            waitCount: waitTools.length,
            sameTurnSpawnBatch,
            subagentMaxOverlap: subOverlap.maxOverlap,
            subagentWallSpanMs: subOverlap.wallSpanMs,
          },
        };
      },
    },
    {
      caseId: "interleaved_read_command",
      name: "Interleaved Read + Parallel Command Coalescing",
      seed: async (ws) => {
        await writeFile(path.join(ws, "p1.txt"), "P1=101\n", "utf8");
        await writeFile(path.join(ws, "p2.txt"), "P2=202\n", "utf8");
      },
      prompt: [
        "In ONE SINGLE TURN, emit ALL 4 of these calls interleaved in order:",
        "1. read_file on p1.txt",
        '2. run_command (parallel: true): node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'C1\',s,e:Date.now()})), 1500)"',
        "3. read_file on p2.txt",
        '4. run_command (parallel: true): node -e "const s=Date.now(); setTimeout(()=>console.log(JSON.stringify({id:\'C2\',s,e:Date.now()})), 1500)"',
        "Then report both file values (101, 202) and both command outputs in your final response.",
      ].join("\n"),
      evaluate: async ({ timeline, metrics }) => {
        const answer = lastAssistantText(timeline);
        const hasP1 = answer.includes("101");
        const hasP2 = answer.includes("202");
        const intervals = [];
        for (const r of metrics.resultRows) {
          const parsed = tryParseJson(r.payload?.content);
          const stdout = parsed?.value?.stdout ?? extractTextFromResult(r.payload?.content);
          const m = /\{"id":"(C\d)","s":(\d+),"e":(\d+)\}/.exec(String(stdout));
          if (m) intervals.push({ id: m[1], startedAt: Number(m[2]), finishedAt: Number(m[3]) });
        }
        const overlapStats = computeMaxIntervalOverlap(intervals);
        const missingCmds = ["C1", "C2"].filter((id) => !intervals.some((iv) => iv.id === id));
        const passed =
          hasP1 &&
          hasP2 &&
          missingCmds.length === 0 &&
          metrics.toolCallsFailed === 0 &&
          overlapStats.maxOverlap >= 2 &&
          overlapStats.wallSpanMs > 0 &&
          overlapStats.wallSpanMs < 4000 &&
          metrics.parallelBatches >= 1;
        return {
          passed,
          trueParallelAchieved: overlapStats.maxOverlap >= 2 && metrics.parallelBatches >= 1,
          details: {
            hasP1,
            hasP2,
            missingCmds,
            maxConcurrentOverlap: overlapStats.maxOverlap,
            wallSpanMs: overlapStats.wallSpanMs,
            parallelBatches: metrics.parallelBatches,
            maxParallelBatchSize: metrics.maxParallelBatchSize,
          },
        };
      },
    },
  ];
}

async function runSingleTurn(client, conversationId, prompt, timeoutMs) {
  const result = await client
    .sendAndWait(
      { conversationId, content: prompt, deliveryMode: "queue" },
      {
        timeoutMs,
        onEvent: async (event) => {
          if (event.type === "tool.approval_requested" && event.tool) {
            await client
              .request("approvals.resolve", {
                toolId: event.tool.id,
                runId: event.runId,
                approved: true,
                scope: "once",
              })
              .catch(() => {});
          }
        },
      },
    )
    .catch(async (error) => {
      await client.request("runs.cancel", { conversationId }).catch(() => {});
      throw error;
    });
  return result;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allCases = buildCases(opts.serverId);
  const byId = new Map(allCases.map((c) => [c.caseId, c]));
  let selected = opts.suite === "all"
    ? allCases
    : (opts.suite
      ? opts.suite.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_SUITE
    ).map((id) => {
      const found = byId.get(id);
      if (!found) throw new Error(`Unknown concurrency case: ${id}`);
      return found;
    });
  if (opts.limit && opts.limit > 0) {
    selected = selected.slice(0, opts.limit);
  }

  await mkdir(path.dirname(opts.outPath), { recursive: true });

  if (opts.dryRun) {
    const tmpWs = path.join(os.tmpdir(), `aster-conc-dry-${Date.now()}`);
    await mkdir(tmpWs, { recursive: true });
    for (const c of selected) {
      const ws = path.join(tmpWs, c.caseId);
      await mkdir(ws, { recursive: true });
      await c.seed(ws);
    }
    await rm(tmpWs, { recursive: true, force: true });
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          benchmark: "concurrency",
          serverId: opts.serverId,
          selectedCount: selected.length,
          cases: selected.map((c) => ({ caseId: c.caseId, name: c.name })),
        },
        null,
        2,
      ),
    );
    return;
  }

  const client = createControlClient({ connectionPath: opts.connectionPath });
  const modelsStatus = await client.request("models.status");
  const modelSelection = resolveModelSelection(modelsStatus, opts.model);

  const report = {
    benchmark: "concurrency",
    serverId: opts.serverId,
    startedAt: new Date().toISOString(),
    requestedModel: opts.model ?? "(aster-default)",
    suiteSize: selected.length,
    results: [],
  };

  for (const [idx, c] of selected.entries()) {
    console.error(`[Concurrency ${idx + 1}/${selected.length}] Running ${c.caseId}...`);
    const startedMs = Date.now();
    const conv = await client.request("conversations.create", {
      ...(modelSelection ? { modelSelection } : {}),
    });
    const usedModel = conv.modelSelection ? `${conv.modelSelection.modelId}` : "(default)";
    await client.request("conversations.rename", {
      conversationId: conv.id,
      title: `[Concurrency] ${c.caseId}`,
    });
    await client.request("conversations.set_permission", {
      conversationId: conv.id,
      permissionMode: "full_access",
    });

    const ws = resolveConversationWorkspace(conv);
    await mkdir(ws, { recursive: true });
    await c.seed(ws);

    let timeline = [];
    let runError = null;
    try {
      const turn = await runSingleTurn(client, conv.id, c.prompt, opts.timeoutMs);
      if (turn.status !== "completed") {
        runError = `status=${turn.status}${turn.error ? `: ${turn.error}` : ""}`;
      }
    } catch (error) {
      runError = error instanceof Error ? error.message : String(error);
    }

    try {
      timeline = await readFullTimeline(client, conv.id);
    } catch {
      timeline = [];
    }
    const jsonlRows = await readConversationJsonl(conv.id);
    const metrics = computeBatchMetrics(timeline, jsonlRows);
    const evalResult = await c.evaluate({ ws, timeline, jsonlRows, metrics });
    const durationMs = Date.now() - startedMs;

    const entry = {
      caseId: c.caseId,
      name: c.name,
      modelUsed: usedModel,
      passed: evalResult.passed && runError === null,
      trueParallelAchieved: evalResult.trueParallelAchieved,
      details: evalResult.details,
      runError,
      durationMs,
      conversationId: conv.id,
      workspaceDir: ws,
      toolCallsTotal: metrics.toolCallsTotal,
      toolCallsFailed: metrics.toolCallsFailed,
      validationFailedCount: metrics.validationFailedCount,
      totalToolTurns: metrics.totalToolTurns,
      parallelBatches: metrics.parallelBatches,
      maxParallelBatchSize: metrics.maxParallelBatchSize,
      toolsUsed: metrics.toolsUsed,
    };
    report.results.push(entry);
    await writeFile(opts.outPath, JSON.stringify(report, null, 2), "utf8");
    console.error(
      `  -> ${entry.passed ? "PASS" : "FAIL"} parallel=${entry.trueParallelAchieved} tools=${entry.toolCallsTotal} (fail=${entry.toolCallsFailed}, batches=${entry.parallelBatches}/${entry.totalToolTurns}) ${Math.round(durationMs / 1000)}s`,
    );
  }

  const passedCount = report.results.filter((r) => r.passed).length;
  const trueParallelCases = report.results.filter((r) => r.trueParallelAchieved).length;
  const totalTools = report.results.reduce((s, r) => s + r.toolCallsTotal, 0);
  const totalFailedTools = report.results.reduce((s, r) => s + r.toolCallsFailed, 0);
  const totalToolTurns = report.results.reduce((s, r) => s + r.totalToolTurns, 0);
  const totalParallelBatches = report.results.reduce((s, r) => s + r.parallelBatches, 0);

  report.finishedAt = new Date().toISOString();
  report.summary = {
    casesRun: report.results.length,
    passedCount,
    trueParallelCases,
    passRate: report.results.length > 0 ? Number(((passedCount / report.results.length) * 100).toFixed(1)) : 0,
    trueParallelRate:
      report.results.length > 0 ? Number(((trueParallelCases / report.results.length) * 100).toFixed(1)) : 0,
    totalTools,
    totalFailedTools,
    totalToolTurns,
    totalParallelBatches,
    parallelTurnRate: totalToolTurns > 0 ? Number(((totalParallelBatches / totalToolTurns) * 100).toFixed(1)) : 0,
    totalDurationMs: report.results.reduce((s, r) => s + r.durationMs, 0),
  };

  await writeFile(opts.outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(
    JSON.stringify(
      {
        reportPath: opts.outPath,
        summary: report.summary,
        results: report.results.map(({ toolsUsed, ...rest }) => rest),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
