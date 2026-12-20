import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createControlClient } from "../../../scripts/aster-control-client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GRADER_BRIDGE = path.join(HERE, "grade-pinchbench.py");
const DEFAULT_EVAL_ROOT = path.join(os.tmpdir(), "aster-evals");

const DEFAULT_SUITE = [
  "task_sanity",
  "task_memory",
  "task_calendar",
  "task_todo_list_cleanup",
  "task_multi_file_refactoring",
  "task_cicd_pipeline_debug",
  "task_k8s_debugging",
  "task_access_log_anomaly",
  "task_skill_search",
  "task_iterative_code_refine",
];

function parseArgs(argv) {
  const opts = {
    pinchbenchDir: process.env.PINCHBENCH_DIR?.trim() || path.join(DEFAULT_EVAL_ROOT, "pinchbench"),
    outPath: path.join(DEFAULT_EVAL_ROOT, "results", "pinchbench-report.json"),
    suite: null,
    limit: null,
    model: null,
    timeoutMs: 240_000,
    dryRun: false,
    includeNetwork: false,
    connectionPath: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--include-network") opts.includeNetwork = true;
    else if (arg === "--pinchbench-dir") opts.pinchbenchDir = path.resolve(argv[++i]);
    else if (arg === "--out") opts.outPath = path.resolve(argv[++i]);
    else if (arg === "--suite") opts.suite = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--model") opts.model = argv[++i];
    else if (arg === "--timeout-ms") opts.timeoutMs = Number(argv[++i]);
    else if (arg === "--connection") opts.connectionPath = argv[++i];
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return opts;
}

function runPython(args) {
  return execFileSync("python", args, {
    encoding: "utf8",
    env: {
      ...process.env,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    },
  });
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

function resolveConversationWorkspace(conversation) {
  if (typeof conversation?.workspaceRootPath === "string" && conversation.workspaceRootPath.length > 0) {
    return conversation.workspaceRootPath;
  }
  const asterHome = process.env.ASTER_HOME?.trim() || path.join(os.homedir(), ".aster");
  return path.join(path.resolve(asterHome), "workspaces", conversation.id);
}

async function seedWorkspaceFiles(pinchbenchDir, workspaceDir, workspaceFiles) {
  await mkdir(workspaceDir, { recursive: true });
  for (const spec of workspaceFiles ?? []) {
    if (typeof spec.content === "string") {
      const dest = path.join(workspaceDir, spec.path);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, spec.content, "utf8");
    } else if (spec.source && spec.dest) {
      const src = path.join(pinchbenchDir, "assets", spec.source);
      const dest = path.join(workspaceDir, spec.dest);
      await mkdir(path.dirname(dest), { recursive: true });
      await cp(src, dest, { force: true });
    }
  }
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

function safeParseJsonObject(raw) {
  if (typeof raw !== "string") return raw && typeof raw === "object" ? raw : {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : { raw: parsed };
  } catch {
    return { raw };
  }
}

function toPinchBenchTranscript(timelineItems) {
  const entries = [];
  for (const item of timelineItems) {
    if (item.kind === "message" && item.role === "assistant" && item.content?.trim()) {
      entries.push({
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text: item.content }],
        },
      });
    } else if (item.kind === "tool") {
      entries.push({
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              name: item.name,
              arguments: safeParseJsonObject(item.arguments),
            },
          ],
        },
      });
    }
  }
  return entries;
}

function computeTelemetry(timelineItems) {
  const tools = timelineItems.filter((item) => item.kind === "tool");
  const failed = tools.filter((t) => ["failed", "rejected", "cancelled"].includes(t.status));
  const validationFailed = tools.filter(
    (t) => typeof t.result === "string" && t.result.includes("VALIDATION_FAILED"),
  );
  const batches = new Map();
  let syntheticSeq = 0;
  for (const t of tools) {
    const key = t.batchId ?? `single_${syntheticSeq++}`;
    batches.set(key, (batches.get(key) ?? 0) + 1);
  }
  const parallelBatches = [...batches.values()].filter((count) => count >= 2).length;
  return {
    toolCallsTotal: tools.length,
    toolCallsFailed: failed.length,
    validationFailedCount: validationFailed.length,
    totalToolTurns: batches.size,
    parallelBatches,
    toolsUsed: tools.map((t) => ({
      name: t.name,
      status: t.status,
      batchId: t.batchId ?? null,
      executionMode: t.executionMode ?? null,
    })),
  };
}

function buildSessions(task) {
  if (Array.isArray(task.sessions) && task.sessions.length > 0) {
    return task.sessions.map((entry) =>
      typeof entry === "string"
        ? { prompt: entry, new_session: false }
        : { prompt: entry.prompt ?? entry.message ?? "", new_session: Boolean(entry.new_session) },
    );
  }
  return [{ prompt: task.prompt, new_session: false }];
}

async function runSingleTurn(client, conversationId, prompt, timeoutMs) {
  let activeRunId;
  const result = await client.sendAndWait(
    { conversationId, content: prompt, deliveryMode: "queue" },
    {
      timeoutMs,
      onSubmission: (sub) => {
        if (sub.kind === "started") activeRunId = sub.runId;
      },
      onEvent: async (event, runId) => {
        if (runId) activeRunId = runId;
        if (event.type === "tool.approval_requested" && event.tool) {
          await client.request("approvals.resolve", {
            toolId: event.tool.id,
            runId: event.runId,
            approved: true,
            scope: "once",
          }).catch(() => {});
        }
      },
    },
  ).catch(async (error) => {
    await client.request("runs.cancel", { conversationId }).catch(() => {});
    throw error;
  });
  return { result, runId: result.runId ?? activeRunId };
}

function selectTasks(allTasks, opts) {
  const byId = new Map(allTasks.map((t) => [t.task_id, t]));
  let selected;
  if (!opts.suite) {
    selected = DEFAULT_SUITE.map((id) => {
      const found = byId.get(id);
      if (!found) throw new Error(`Default PinchBench task missing: ${id}`);
      return found;
    });
  } else if (opts.suite === "all-local") {
    selected = allTasks;
  } else {
    selected = opts.suite.split(",").map((s) => s.trim()).filter(Boolean).map((id) => {
      const found = byId.get(id);
      if (!found) throw new Error(`Unknown or non-Windows-auto PinchBench task: ${id}`);
      return found;
    });
  }
  if (opts.limit !== null && Number.isFinite(opts.limit) && opts.limit > 0) {
    selected = selected.slice(0, opts.limit);
  }
  return selected;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const listArgs = [GRADER_BRIDGE, "--pinchbench-dir", opts.pinchbenchDir, "--list-windows-auto"];
  if (opts.includeNetwork) listArgs.push("--include-network");
  const allTasks = JSON.parse(runPython(listArgs));
  const selectedTasks = selectTasks(allTasks, opts);

  const outDir = path.dirname(opts.outPath);
  await mkdir(outDir, { recursive: true });

  if (opts.dryRun) {
    const dryScratch = path.join(os.tmpdir(), `aster-pinchbench-dry-${Date.now()}`);
    await rm(dryScratch, { recursive: true, force: true });
    const verified = [];
    for (const task of selectedTasks) {
      const ws = path.join(dryScratch, task.task_id);
      await seedWorkspaceFiles(opts.pinchbenchDir, ws, task.workspace_files);
      const mockTranscript = path.join(ws, "_mock_transcript.json");
      await writeFile(
        mockTranscript,
        JSON.stringify([{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Hello, I'm ready!" }] } }]),
        "utf8",
      );
      const grade = JSON.parse(
        runPython([
          GRADER_BRIDGE,
          "--pinchbench-dir", opts.pinchbenchDir,
          "--task-id", task.task_id,
          "--workspace", ws,
          "--transcript-json", mockTranscript,
        ]),
      );
      verified.push({
        taskId: task.task_id,
        category: task.category,
        sessions: buildSessions(task).length,
        mockGradeRan: typeof grade.score === "number",
        mockScore: grade.score,
      });
    }
    await rm(dryScratch, { recursive: true, force: true });
    console.log(JSON.stringify({
      mode: "dry-run",
      benchmark: "pinchbench",
      pinchbenchDir: opts.pinchbenchDir,
      totalAvailableWindowsAuto: allTasks.length,
      selectedCount: verified.length,
      tasks: verified,
    }, null, 2));
    return;
  }

  const client = createControlClient({ connectionPath: opts.connectionPath });
  const modelsStatus = await client.request("models.status");
  const modelSelection = resolveModelSelection(modelsStatus, opts.model);
  const transcriptsDir = path.join(outDir, "_tmp_transcripts");
  await mkdir(transcriptsDir, { recursive: true });

  const runMeta = {
    benchmark: "pinchbench",
    startedAt: new Date().toISOString(),
    requestedModel: opts.model ?? "(aster-default)",
    suiteSize: selectedTasks.length,
    results: [],
  };

  for (const [idx, task] of selectedTasks.entries()) {
    console.error(`[PinchBench ${idx + 1}/${selectedTasks.length}] Running ${task.task_id} (${task.category})...`);
    const startedMs = Date.now();
    const sessions = buildSessions(task);

    let activeConv = await client.request("conversations.create", {
      ...(modelSelection ? { modelSelection } : {}),
    });
    const usedModel = activeConv.modelSelection ? `${activeConv.modelSelection.modelId}` : "(default)";
    await client.request("conversations.rename", {
      conversationId: activeConv.id,
      title: `[PinchBench] ${task.task_id}`,
    });
    await client.request("conversations.set_permission", {
      conversationId: activeConv.id,
      permissionMode: "full_access",
    });

    let activeWorkspace = resolveConversationWorkspace(activeConv);
    await seedWorkspaceFiles(opts.pinchbenchDir, activeWorkspace, task.workspace_files);

    const conversationIds = [activeConv.id];
    const combinedTranscript = [];
    const combinedTimeline = [];
    let runError = null;
    const perTaskTimeout = Math.max(opts.timeoutMs, (task.timeout_seconds ?? 120) * 1500);

    try {
      for (let sIdx = 0; sIdx < sessions.length; sIdx++) {
        const session = sessions[sIdx];
        if (sIdx > 0 && session.new_session) {
          const prevTimeline = await readFullTimeline(client, activeConv.id);
          combinedTimeline.push(...prevTimeline);
          combinedTranscript.push(...toPinchBenchTranscript(prevTimeline));

          const prevWorkspace = activeWorkspace;
          activeConv = await client.request("conversations.create", {
            ...(modelSelection ? { modelSelection } : {}),
          });
          await client.request("conversations.rename", {
            conversationId: activeConv.id,
            title: `[PinchBench] ${task.task_id} (session ${sIdx + 1})`,
          });
          await client.request("conversations.set_permission", {
            conversationId: activeConv.id,
            permissionMode: "full_access",
          });
          activeWorkspace = resolveConversationWorkspace(activeConv);
          await mkdir(activeWorkspace, { recursive: true });
          await cp(prevWorkspace, activeWorkspace, { recursive: true, force: true });
          conversationIds.push(activeConv.id);
        }

        const turn = await runSingleTurn(client, activeConv.id, session.prompt, perTaskTimeout);
        if (turn.result.status !== "completed") {
          runError = `Session ${sIdx + 1} finished with status=${turn.result.status}${turn.result.error ? `: ${turn.result.error}` : ""}`;
          break;
        }
      }
      const lastTimeline = await readFullTimeline(client, activeConv.id);
      combinedTimeline.push(...lastTimeline);
      combinedTranscript.push(...toPinchBenchTranscript(lastTimeline));
    } catch (error) {
      runError = error instanceof Error ? error.message : String(error);
      try {
        const lastTimeline = await readFullTimeline(client, activeConv.id);
        combinedTimeline.push(...lastTimeline);
        combinedTranscript.push(...toPinchBenchTranscript(lastTimeline));
      } catch {
        // Ignore secondary timeline recovery errors
      }
    }

    const transcriptFile = path.join(transcriptsDir, `${task.task_id}.json`);
    await writeFile(transcriptFile, JSON.stringify(combinedTranscript), "utf8");

    const grade = JSON.parse(
      runPython([
        GRADER_BRIDGE,
        "--pinchbench-dir", opts.pinchbenchDir,
        "--task-id", task.task_id,
        "--workspace", activeWorkspace,
        "--transcript-json", transcriptFile,
      ]),
    );
    const telemetry = computeTelemetry(combinedTimeline);
    const durationMs = Date.now() - startedMs;
    const entry = {
      taskId: task.task_id,
      name: task.name,
      category: task.category,
      modelUsed: usedModel,
      score: grade.score,
      maxScore: grade.max_score,
      passed: grade.score >= 0.9999 && runError === null,
      breakdown: grade.breakdown,
      notes: grade.notes,
      runError,
      durationMs,
      conversationIds,
      workspaceDir: activeWorkspace,
      ...telemetry,
    };
    runMeta.results.push(entry);
    await writeFile(opts.outPath, JSON.stringify(runMeta, null, 2), "utf8");
    console.error(
      `  -> ${entry.passed ? "PASS" : "PARTIAL/FAIL"} score=${entry.score.toFixed(2)} tools=${entry.toolCallsTotal} (fail=${entry.toolCallsFailed}, valFail=${entry.validationFailedCount}, parallel=${entry.parallelBatches}/${entry.totalToolTurns}) ${Math.round(durationMs / 1000)}s`,
    );
  }

  const count = runMeta.results.length;
  const totalScore = runMeta.results.reduce((sum, r) => sum + r.score, 0);
  const fullPassCount = runMeta.results.filter((r) => r.passed).length;
  const totalTools = runMeta.results.reduce((sum, r) => sum + r.toolCallsTotal, 0);
  const totalFailedTools = runMeta.results.reduce((sum, r) => sum + r.toolCallsFailed, 0);
  const totalValFailed = runMeta.results.reduce((sum, r) => sum + r.validationFailedCount, 0);
  const totalToolTurns = runMeta.results.reduce((sum, r) => sum + r.totalToolTurns, 0);
  const totalParallelBatches = runMeta.results.reduce((sum, r) => sum + r.parallelBatches, 0);

  runMeta.finishedAt = new Date().toISOString();
  runMeta.summary = {
    tasksRun: count,
    fullPassCount,
    averageScore: count > 0 ? Number((totalScore / count).toFixed(4)) : 0,
    percentageScore: count > 0 ? Number(((totalScore / count) * 100).toFixed(1)) : 0,
    totalTools,
    totalFailedTools,
    toolSuccessRate: totalTools > 0 ? Number((((totalTools - totalFailedTools) / totalTools) * 100).toFixed(1)) : 100,
    totalValidationFailed: totalValFailed,
    totalToolTurns,
    totalParallelBatches,
    parallelTurnRate: totalToolTurns > 0 ? Number(((totalParallelBatches / totalToolTurns) * 100).toFixed(1)) : 0,
    totalDurationMs: runMeta.results.reduce((sum, r) => sum + r.durationMs, 0),
  };

  await writeFile(opts.outPath, JSON.stringify(runMeta, null, 2), "utf8");
  console.log(JSON.stringify({ reportPath: opts.outPath, summary: runMeta.summary, results: runMeta.results.map(({ toolsUsed, ...rest }) => rest) }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
