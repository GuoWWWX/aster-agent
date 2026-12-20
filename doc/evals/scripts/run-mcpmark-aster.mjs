import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createControlClient } from "../../../scripts/aster-control-client.mjs";

const DEFAULT_EVAL_ROOT = path.join(os.tmpdir(), "aster-evals");

// Windows-compatible suite (excludes standard/folder_structure/structure_mirror due to
// POSIX `/` expectation in upstream verify.py `complex_structure_mirror/{mirror_path.relative_to(...)}`).
const DEFAULT_SUITE = [
  "easy/file_context/pattern_matching",
  "easy/folder_structure/structure_analysis",
  "easy/student_database/duplicate_name",
  "standard/desktop_template/budget_computation",
  "standard/desktop/timeline_extraction",
  "standard/file_context/duplicates_searching",
  "standard/student_database/english_talent",
  "standard/legal_document/dispute_review",
];

const BYPASS_BUILTIN_TOOLS = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "replace_in_file",
  "delete_file",
  "apply_patch",
  "find_files",
  "search_text",
  "run_command",
  "terminal_control",
]);

function parseArgs(argv) {
  const opts = {
    mcpmarkDir: process.env.MCPMARK_DIR?.trim() || path.join(DEFAULT_EVAL_ROOT, "mcpmark"),
    envsDir: process.env.MCPMARK_ENVS_DIR?.trim() || path.join(DEFAULT_EVAL_ROOT, "mcpmark-envs"),
    sandbox: path.join(DEFAULT_EVAL_ROOT, "mcpmark-sandbox"),
    outPath: path.join(DEFAULT_EVAL_ROOT, "results", "mcpmark-report.json"),
    suite: null,
    limit: null,
    serverId: "mcpmark-fs",
    model: null,
    timeoutMs: 300_000,
    dryRun: false,
    connectionPath: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--mcpmark-dir") opts.mcpmarkDir = path.resolve(argv[++i]);
    else if (arg === "--envs-dir") opts.envsDir = path.resolve(argv[++i]);
    else if (arg === "--sandbox") opts.sandbox = path.resolve(argv[++i]);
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

async function ensureCategoryFixtureCached(envsDir, category) {
  const targetDir = path.join(envsDir, category);
  if (existsSync(targetDir)) return targetDir;

  await mkdir(envsDir, { recursive: true });
  const zipPath = path.join(envsDir, `${category}.zip`);
  if (!existsSync(zipPath)) {
    const url = `https://storage.mcpmark.ai/filesystem/${category}.zip`;
    console.error(`Downloading MCPMark fixture ${url}...`);
    execFileSync("curl.exe", ["-fsSL", "-o", zipPath, url], { stdio: "inherit" });
  }

  const pyExtract = `
import os, pathlib, shutil, zipfile
from datetime import datetime

zip_path = pathlib.Path(r"""${zipPath}""")
target_dir = pathlib.Path(r"""${targetDir}""")
tmp_dir = target_dir.parent / ("_tmp_" + target_dir.name)

def win_long(p: pathlib.Path) -> str:
    s = str(p.resolve())
    prefix = chr(92) * 2 + "?" + chr(92)
    return s if os.name != "nt" or s.startswith(prefix) else prefix + s

if tmp_dir.exists():
    shutil.rmtree(win_long(tmp_dir))
tmp_dir.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(zip_path, "r") as zf:
    infos = [i for i in zf.infolist() if "__MACOSX" not in i.filename]
    for info in infos:
        rel = info.filename.lstrip("/")
        if not rel:
            continue
        target = (tmp_dir / rel).resolve()
        if not target.is_relative_to(tmp_dir.resolve()):
            raise ValueError("Invalid fixture path")
        dest = pathlib.Path(win_long(target))
        if info.is_dir():
            os.makedirs(str(dest), exist_ok=True)
        else:
            os.makedirs(str(dest.parent), exist_ok=True)
            with zf.open(info, "r") as src, open(str(dest), "wb") as dst:
                shutil.copyfileobj(src, dst)
            dt = datetime(*info.date_time).timestamp()
            os.utime(str(dest), (dt, dt))
    for info in sorted([i for i in infos if i.is_dir()], key=lambda x: len(x.filename), reverse=True):
        dest = pathlib.Path(win_long(tmp_dir / info.filename.lstrip("/")))
        if os.path.exists(str(dest)):
            dt = datetime(*info.date_time).timestamp()
            os.utime(str(dest), (dt, dt))
entries = list(tmp_dir.iterdir())
if len(entries) == 1 and entries[0].is_dir() and entries[0].name == target_dir.name:
    shutil.move(win_long(entries[0]), win_long(target_dir))
    shutil.rmtree(win_long(tmp_dir))
else:
    os.rename(win_long(tmp_dir), win_long(target_dir))
`;
  execFileSync("python", ["-c", pyExtract], {
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    stdio: "inherit",
  });
  return targetDir;
}

async function resetSandboxFromFixture(fixtureDir, sandboxDir) {
  await rm(sandboxDir, { recursive: true, force: true });
  await mkdir(sandboxDir, { recursive: true });
  await cp(fixtureDir, sandboxDir, { recursive: true, force: true, preserveTimestamps: true });
}

function runVerifier(verifyScript, sandboxDir) {
  const proc = spawnSync("python", [verifyScript], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      FILESYSTEM_TEST_DIR: sandboxDir,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    },
  });
  return {
    passed: proc.status === 0,
    exitCode: proc.status,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  };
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

function analyzeMcpUsage(timelineItems, serverId) {
  const tools = timelineItems.filter((item) => item.kind === "tool");
  const mcpPrefix = `mcp__${serverId}__`;
  const mcpCalls = [];
  const bypassCalls = [];

  for (const t of tools) {
    if (t.name === "mcp_list_tools" || t.name === "mcp_call_tool" || t.name.startsWith(mcpPrefix)) {
      mcpCalls.push(t);
    } else if (BYPASS_BUILTIN_TOOLS.has(t.name)) {
      bypassCalls.push(t);
    }
  }
  const mcpFailures = mcpCalls.filter((t) => ["failed", "rejected", "cancelled"].includes(t.status));
  const validationFailed = tools.filter(
    (t) => typeof t.result === "string" && t.result.includes("VALIDATION_FAILED"),
  );
  const batches = new Map();
  let seq = 0;
  for (const t of tools) {
    const key = t.batchId ?? `single_${seq++}`;
    batches.set(key, (batches.get(key) ?? 0) + 1);
  }
  return {
    toolCallsTotal: tools.length,
    mcpToolCalls: mcpCalls.length,
    mcpFailures: mcpFailures.length,
    validationFailedCount: validationFailed.length,
    bypassBuiltinCount: bypassCalls.length,
    bypassToolNames: [...new Set(bypassCalls.map((t) => t.name))],
    mcpOnly: mcpCalls.length > 0 && bypassCalls.length === 0,
    totalToolTurns: batches.size,
    parallelBatches: [...batches.values()].filter((c) => c >= 2).length,
  };
}

async function loadTaskSpec(mcpmarkDir, relTaskId) {
  const parts = relTaskId.split("/");
  if (parts.length !== 3) {
    throw new Error(`Invalid MCPMark task id "${relTaskId}". Expected "<tier>/<category>/<task_name>".`);
  }
  const [tier, category, name] = parts;
  const taskDir = path.join(mcpmarkDir, "tasks", "filesystem", tier, category, name);
  const descPath = path.join(taskDir, "description.md");
  const verifyPath = path.join(taskDir, "verify.py");
  if (!existsSync(descPath) || !existsSync(verifyPath)) {
    throw new Error(`Missing description.md or verify.py for ${relTaskId} in ${taskDir}`);
  }
  return {
    taskId: relTaskId,
    tier,
    category,
    name,
    description: await readFile(descPath, "utf8"),
    verifyPath,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const suiteIds = opts.suite
    ? opts.suite.split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_SUITE;
  const limitedIds = opts.limit && opts.limit > 0 ? suiteIds.slice(0, opts.limit) : suiteIds;
  const specs = await Promise.all(limitedIds.map((id) => loadTaskSpec(opts.mcpmarkDir, id)));

  await mkdir(opts.envsDir, { recursive: true });
  await mkdir(path.dirname(opts.outPath), { recursive: true });

  if (opts.dryRun) {
    const dryChecks = [];
    for (const spec of specs) {
      const fixtureDir = await ensureCategoryFixtureCached(opts.envsDir, spec.category);
      await resetSandboxFromFixture(fixtureDir, opts.sandbox);
      const check = runVerifier(spec.verifyPath, opts.sandbox);
      dryChecks.push({
        taskId: spec.taskId,
        category: spec.category,
        verifierLoadedCleanly: check.exitCode === 0 || check.exitCode === 1,
        initialVerifierExit: check.exitCode,
        initialStderr: check.stderr.trim(),
      });
    }
    console.log(JSON.stringify({
      mode: "dry-run",
      benchmark: "mcpmark",
      mcpmarkDir: opts.mcpmarkDir,
      serverId: opts.serverId,
      sandbox: opts.sandbox,
      selectedCount: dryChecks.length,
      tasks: dryChecks,
    }, null, 2));
    return;
  }

  const client = createControlClient({ connectionPath: opts.connectionPath });
  const modelsStatus = await client.request("models.status");
  const modelSelection = resolveModelSelection(modelsStatus, opts.model);

  const report = {
    benchmark: "mcpmark",
    serverId: opts.serverId,
    sandbox: opts.sandbox,
    startedAt: new Date().toISOString(),
    requestedModel: opts.model ?? "(aster-default)",
    suiteSize: specs.length,
    results: [],
  };

  for (const [idx, spec] of specs.entries()) {
    console.error(`[MCPMark ${idx + 1}/${specs.length}] Running ${spec.taskId}...`);
    const startedMs = Date.now();
    const fixtureDir = await ensureCategoryFixtureCached(opts.envsDir, spec.category);
    await resetSandboxFromFixture(fixtureDir, opts.sandbox);

    const conv = await client.request("conversations.create", {
      ...(modelSelection ? { modelSelection } : {}),
    });
    const usedModel = conv.modelSelection ? `${conv.modelSelection.modelId}` : "(default)";
    await client.request("conversations.rename", {
      conversationId: conv.id,
      title: `[MCPMark] ${spec.taskId}`,
    });
    await client.request("conversations.set_permission", {
      conversationId: conv.id,
      permissionMode: "full_access",
    });

    const prompt = [
      `[MCP Benchmark Execution Rules]`,
      `- Target root directory for this task: ${opts.sandbox}`,
      `- You MUST perform ALL filesystem inspection, search, creation, editing, and moves exclusively through the MCP server "${opts.serverId}" (call mcp_list_tools with serverId="${opts.serverId}" first, then use mcp_call_tool or mcp__${opts.serverId}__<tool>).`,
      `- Do NOT use built-in read_file, write_file, edit_file, find_files, search_text, run_command, or terminal_control to inspect or modify files in ${opts.sandbox}.`,
      `- Do NOT spawn subagents; complete the task yourself using MCP "${opts.serverId}" tools.`,
      ``,
      `--- Task Description ---`,
      spec.description,
    ].join("\n");

    let runError = null;
    try {
      const turn = await client.sendAndWait(
        { conversationId: conv.id, content: prompt, deliveryMode: "queue" },
        {
          timeoutMs: opts.timeoutMs,
          onEvent: async (event) => {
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
      );
      if (turn.status !== "completed") {
        runError = `Run finished with status=${turn.status}${turn.error ? `: ${turn.error}` : ""}`;
      }
    } catch (error) {
      await client.request("runs.cancel", { conversationId: conv.id }).catch(() => {});
      runError = error instanceof Error ? error.message : String(error);
    }

    const timeline = await readFullTimeline(client, conv.id).catch(() => []);
    const mcpStats = analyzeMcpUsage(timeline, opts.serverId);
    const verify = runVerifier(spec.verifyPath, opts.sandbox);
    const durationMs = Date.now() - startedMs;

    const entry = {
      taskId: spec.taskId,
      tier: spec.tier,
      category: spec.category,
      modelUsed: usedModel,
      passed: verify.passed && runError === null,
      strictMcpPassed: verify.passed && mcpStats.mcpOnly && runError === null,
      verifyExitCode: verify.exitCode,
      verifierOutput: (verify.stdout + (verify.stderr ? `\n[stderr]\n${verify.stderr}` : "")).slice(-2000),
      runError,
      durationMs,
      conversationId: conv.id,
      ...mcpStats,
    };
    report.results.push(entry);
    await writeFile(opts.outPath, JSON.stringify(report, null, 2), "utf8");
    console.error(
      `  -> ${entry.passed ? "PASS" : "FAIL"} strictMcp=${entry.strictMcpPassed} mcpCalls=${entry.mcpToolCalls} (fail=${entry.mcpFailures}, bypass=${entry.bypassBuiltinCount}) ${Math.round(durationMs / 1000)}s`,
    );
  }

  const count = report.results.length;
  const passedCount = report.results.filter((r) => r.passed).length;
  const strictPassedCount = report.results.filter((r) => r.strictMcpPassed).length;
  const totalMcpCalls = report.results.reduce((sum, r) => sum + r.mcpToolCalls, 0);
  const totalMcpFailures = report.results.reduce((sum, r) => sum + r.mcpFailures, 0);
  const totalTools = report.results.reduce((sum, r) => sum + r.toolCallsTotal, 0);
  const totalBypass = report.results.reduce((sum, r) => sum + r.bypassBuiltinCount, 0);
  const totalTurns = report.results.reduce((sum, r) => sum + r.totalToolTurns, 0);
  const totalParallel = report.results.reduce((sum, r) => sum + r.parallelBatches, 0);

  report.finishedAt = new Date().toISOString();
  report.summary = {
    tasksRun: count,
    passedCount,
    strictMcpPassedCount: strictPassedCount,
    passRate: count > 0 ? Number(((passedCount / count) * 100).toFixed(1)) : 0,
    strictMcpPassRate: count > 0 ? Number(((strictPassedCount / count) * 100).toFixed(1)) : 0,
    totalTools,
    totalMcpCalls,
    totalMcpFailures,
    mcpCallSuccessRate: totalMcpCalls > 0 ? Number((((totalMcpCalls - totalMcpFailures) / totalMcpCalls) * 100).toFixed(1)) : 0,
    totalBypassBuiltinCalls: totalBypass,
    totalToolTurns: totalTurns,
    totalParallelBatches: totalParallel,
    parallelTurnRate: totalTurns > 0 ? Number(((totalParallel / totalTurns) * 100).toFixed(1)) : 0,
    totalDurationMs: report.results.reduce((sum, r) => sum + r.durationMs, 0),
  };

  await writeFile(opts.outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ reportPath: opts.outPath, summary: report.summary, results: report.results.map(({ verifierOutput, ...rest }) => rest) }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
