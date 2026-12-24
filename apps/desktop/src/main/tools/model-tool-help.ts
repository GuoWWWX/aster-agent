import type { ModelToolDefinition } from "@agent/core";
import { isRecord } from "@agent/protocol";

// Provider-only wording. Handler definitions remain the source of validation,
// detailed manuals and queued-run compatibility hashes.
type ToolHelp = { summary: string; fields?: Readonly<Record<string, string>> };
const nativeHelp = new Map<string, ToolHelp>([
  ["submit_team_work_item", {
    summary: "Queue durable work only on explicit Team @mention or handoff request. Reuse the exact visible instance and scope. Never create a Team. Enabled Teams dispatch automatically when capacity allows.",
    fields: {
      acceptanceCriteria: "Concrete acceptance checks.",
      modelId: "Pair with providerId or omit both to inherit.",
      providerId: "UUID from list_models. Requires modelId.",
      reasoning: "Inherit if omitted. Override alone or with the model pair. Use null for auto/default.",
      priority: "Normal unless explicitly requested otherwise.",
      requirement: "Complete user requirement and essential context.",
      teamInstanceId: "Exact ID from the visible Team directory.",
      title: "Specific Team board title.",
    },
  }],
  ["get_team_work_item_status", {
    summary: "Read this conversation's Team progress and results when requested or needed. No canvas. Avoid polling.",
    fields: { workItemId: "Submission ID. Omit to list recent IDs." },
  }],
  ["run_command", {
    summary: "Run one non-interactive workspace command. When several jobs are independent, emit ALL their run_command calls in the SAME assistant turn before waiting. One call per job. A single call with parallel=true cannot overlap later turns. Set parallel=false for shared state. Use terminal_control with presentation=inline for conversation-internal interactive SSH/REPL, or sidebar for a visible side terminal. Nonzero final exit means failure.",
    fields: {
      description: "Short purpose with action, target and key conditions, in the user's language. Omit for the command itself.",
      mode: "batch for finite jobs, service for persistent servers/watchers.",
      parallel: "Batch independent calls together. False for shared writes or ordering.",
      timeoutMs: "Lifetime limit. Default 30 min for batch, unlimited for service. Null disables.",
      serviceName: "Display name for a persistent service.",
      yieldTimeMs: "Wait for output, then return running with commandId if unfinished. Does not stop the process.",
    },
  }],
  ["read_command_output", {
    summary: "Read incremental stdout/stderr without rerunning. Reuse both offsets. Confirm completedAt and exitCode before dependent work. Do independent work between reads.",
    fields: {
      commandId: "ID returned by run_command or list_background_commands.",
      stdoutOffset: "Previous nextStdoutOffset.",
      stderrOffset: "Previous nextStderrOffset.",
      maxChars: "Per stream. Check truncated for retention limits.",
      yieldTimeMs: "Maximum wait, 0 for immediate status. Never stops the process.",
    },
  }],
  ["stop_command", {
    summary: "Stop one command. If its ID is missing use list_background_commands. Null completedAt means unconfirmed exit.",
  }],
  ["read_file", {
    summary: "Read workspace UTF-8 text (up to 250000 bytes per range). Read known paths directly. Batch independent files together. Use nextStartLine to continue. totalLines is null before EOF.",
    fields: {
      startLine: "First line, one-based.",
      lineCount: "Preferred limit in lines. Omit endLine.",
      endLine: "Alternative inclusive line number >= startLine. Omit lineCount.",
    },
  }],
  ["find_files", {
    summary: "Find files by glob. Results use workspace-relative POSIX paths. Ignored files may be omitted.",
    fields: { pattern: "Glob relative to path, e.g. **/package.json. Close brace lists." },
  }],
  ["search_text", {
    summary: "Search workspace text using ripgrep. No matches is success. Directories honor ignore files. For counts, context lines or multiple patterns run rg via run_command.",
    fields: {
      caseMode: "Smart follows query casing.",
      excludeGlobs: "Workspace-relative exclude globs.",
      includeGlobs: "Workspace-relative include globs.",
      path: "File or directory relative to workspace. Empty for root.",
    },
  }],
  ["write_file", {
    summary: "Propose a complete UTF-8 file. Creates missing parents on approval. For existing files read first and set overwrite=true.",
  }],
  ["apply_patch", {
    summary: "Edit one existing file after reading it. Use ---/+++ unified diff or *** Begin Patch / *** Update File: path / @@ / *** End Patch. Prefix context with space, deletions -, additions +. Require unique exact whole lines in source order. For fragments use replace_in_file. No add, delete or move.",
  }],
  ["request_user_input", {
    summary: "Ask 1–3 short questions asynchronously. Omit options for free text or offer 2–6 distinct complete choices in the user's language. Each needs text and recommended, exactly one true. Continue independent work. Wait only if blocked.",
  }],
  ["wait_for_user_input", {
    summary: "Wait for selected question IDs here or from children without polling. Timeout leaves questions open.",
  }],
  ["update_task_list", {
    summary: "Start the local checklist for complex work or when explicitly requested, even for one step. Resubmit all steps together. Use running for each active step. Provide reason only for blocked or failed steps (required). Close all-complete lists with close=true. Persistent goals are separate.",
  }],
  ["load_skill", {
    summary: "Read one enabled SKILL.md on the next turn. Reuse active skills. References load separately.",
  }],
  ["read_skill_reference", {
    summary: "Read a needed reference using the path from load_skill. Reuse unchanged references in context.",
  }],
]);

export function withConciseToolHelp(definition: ModelToolDefinition): ModelToolDefinition {
  const help = nativeHelp.get(definition.name);
  if (!help) return definition;
  const result = { ...definition, description: help.summary };
  const { properties } = definition.parameters;
  if (!help.fields || !isRecord(properties)) return result;
  const fields = { ...properties };
  for (const [key, description] of Object.entries(help.fields)) {
    const field = fields[key];
    if (isRecord(field) && typeof field.description === "string") fields[key] = { ...field, description };
  }
  return { ...result, parameters: { ...definition.parameters, properties: fields } };
}
