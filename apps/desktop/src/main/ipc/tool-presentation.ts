import { isRecord, shouldMaskTerminalInput, type ConversationTimelineItem, type ConversationTimelinePage, type ConversationToolItem } from "@agent/protocol";
import { toProjectRelativePatchPath } from "../tools/project/diff-utils.js";

function failedPatchPath(patch: unknown): string | undefined {
  if (typeof patch !== "string") return undefined;
  const target = patch.match(/^\*\*\* Begin Patch\r?\n\*\*\* Update File: ([^\r\n]+)/u)?.[1]
    ?? patch.match(/^--- [^\r\n]+\r?\n\+\+\+ ([^\t\r\n]+)/mu)?.[1];
  if (!target) return undefined;
  try {
    return toProjectRelativePatchPath(target);
  } catch {
    return undefined;
  }
}

function objectPayload(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

// Ordinary rows only need a label, status and any inline deliverable.
// Keep custom payloads in the journal until the user requests a single item.
const expandable = new Set([
  "get_project_info", "list_directory", "list_project_operations", "wait_for_project_operation",
  "search_text", "find_files", "web_search", "read_attachment", "list_agent_conversations", "terminal_control",
]);

const inlineResults = new Set([
  "view_image", "view_attachments", "generate_images", "spawn_subagent", "list_subagents",
  "wait_for_subagents", "send_agent_message", "wait_for_agent_message", "read_agent_conversation",
  "stop_command", "wait_for_commands", "office_preview_pages", "office_run_script",
  "office_edit_document", "office_write_document", "office_read_document",
]);

function select(source: Record<string, unknown>, ...keys: string[]) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]));
}

function rowArguments(item: ConversationToolItem): string {
  const args = objectPayload(item.arguments);
  if (!args) return "{}";
  switch (item.name) {
    case "run_command":
      return JSON.stringify(select(args, "description", "mode", "serviceName",
        ...(typeof args.description === "string" && args.description.trim() ? [] : ["command"])));
    case "terminal_control": {
      const summary = select(args, "action", "command", "presentation", "expectedContext", "sensitiveInput");
      if (args.action === "create" && args.presentation == null) {
        const payload = item.result ? objectPayload(item.result) : null;
        if (payload?.ok === true && isRecord(payload.value) && payload.value.opened === true) {
          summary.presentation = payload.value.presentation === "inline" ? "inline" : "sidebar";
        } else summary.presentation = "inline";
      }
      return JSON.stringify(summary);
    }
    case "request_user_input": return JSON.stringify(select(args, "questions"));
    case "activate_toolkit": return JSON.stringify(select(args, "toolNames", "toolkits", "deactivate", "compareOnly"));
    case "present_html":
      return JSON.stringify({ ...select(args, "action", "path", "language", "frames", "sourceRef"),
        ...(Array.isArray(args.pages) ? { pages: args.pages.map(() => null) } : {}) });
    case "apply_patch":
      if (item.status === "failed") return JSON.stringify({ path: failedPatchPath(args.patch) });
      return JSON.stringify(select(args, "path", ...(item.diff === null ? ["patch"] : [])));
    case "spawn_subagent": return JSON.stringify(select(args, "name", "icon"));
    case "send_agent_message":
    case "read_agent_conversation":
    case "wait_for_agent_message": return JSON.stringify(select(args, "conversationId", "conversationIds"));
    case "read_file":
    case "read_external_file": return JSON.stringify(select(args, "path", "startLine", "endLine", "lineCount"));
    case "view_attachments":
    case "view_image": return JSON.stringify(select(args, "paths", "attachment_ids"));
    case "read_tool_output": return JSON.stringify(select(args, "query", "tailLines", "startLine"));
    case "read_app_manual": return JSON.stringify(select(args, "topic", "query"));
    case "load_skill": return JSON.stringify(select(args, "skillId"));
    case "generate_images": return JSON.stringify(select(args, "count"));
    case "wait_for_commands": return JSON.stringify(select(args, "commandIds"));
    case "write_file": return JSON.stringify(select(args, "path", "overwrite"));
    case "office_run_script": return JSON.stringify(select(args, "path", "outputs"));
    case "annotate_image": return JSON.stringify(select(args, "path", "outputPath"));
    case "read_attachment":
    case "external_read":
    case "replace_in_file":
    case "delete_file":
    case "list_directory":
    case "office_preview_pages":
    case "office_read_document":
    case "office_write_document":
    case "office_edit_document": return JSON.stringify(select(args, "path"));
    case "find_files": return JSON.stringify(select(args, "pattern"));
    case "search_text":
    case "web_search": return JSON.stringify(select(args, "query"));
    case "browser_control":
    case "local_browser_control":
    case "computer_use":
    case "voice_call":
    case "manage_memory":
    case "manage_companion_watchers": return JSON.stringify(select(args, "action"));
    default: return "{}";
  }
}

function rowResult(item: ConversationToolItem): string | null {
  if (!item.result || inlineResults.has(item.name)) return item.result;
  const payload = objectPayload(item.result);
  if (typeof payload?.error === "string" && payload.error) return JSON.stringify({ error: payload.error });
  if (!payload || !isRecord(payload.value)) return item.status === "failed" && !payload ? item.result : null;
  const value = payload.value;
  const receipt = (...keys: string[]) => JSON.stringify({ ok: payload.ok, value: select(value, ...keys) });
  switch (item.name) {
    case "read_file":
    case "read_external_file": return receipt("path", "startLine", "endLine", "totalLines");
    case "activate_toolkit": return receipt("activatedSkills");
    case "load_skill": return isRecord(value.skill) ? JSON.stringify({ ok: payload.ok, value: {
      skill: select(value.skill, "name"),
    } }) : null;
    case "submit_team_work_item": return receipt("id", "teamId", "teamInstanceId", "title");
    case "write_file":
    case "replace_in_file":
    case "apply_patch":
    case "delete_file": return receipt("operation", "status", "path");
    case "present_html":
      if (value.presentation !== undefined) return item.result;
      // "latest" is resolved during capture. Final Markdown needs that exact
      // pair of IDs, even after another revision or a history reload.
      return receipt("image", "images", "coordinateSpace", "width", "height", "mimeType", "language", "frames", "path",
        "sourceRef", "displayRef");
    case "browser_control":
    case "computer_use":
    case "annotate_image": return receipt("image", "images", "coordinateSpace", "width", "height", "mimeType");
    case "run_command": return receipt("commandId", "exitCode", "completedAt", "mode", "startedAt", "status", "timedOut", "truncated");
    default: return null;
  }
}

function redactTerminalDisplay(item: ConversationToolItem): ConversationToolItem {
  if (!shouldMaskTerminalInput(item.name, item.arguments, item.result)) return item;
  const args = objectPayload(item.arguments) ?? {};
  const original = typeof args.command === "string" && args.command !== "••••••" ? args.command : null;
  const redact = (value: unknown): unknown => {
    if (typeof value === "string") return original ? value.split(original).join("••••••") : value;
    if (Array.isArray(value)) return value.map(redact);
    if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, redact(field)]));
    return value;
  };
  const result = item.result === null ? null : objectPayload(item.result);
  return { ...item, arguments: JSON.stringify({ ...args, command: "••••••", sensitiveInput: true }),
    result: result === null ? item.result === null ? null : "敏感输入的输出已隐藏" : JSON.stringify(redact(result)) };
}

export function presentTool(rawItem: ConversationToolItem): ConversationToolItem {
  const item = redactTerminalDisplay(rawItem);
  // Approval must show exactly what the user is authorizing.
  if (item.status === "awaiting_approval" || item.deferredPayload) return item;
  const result = rowResult(item);
  const deferredPayload = item.name === "run_command" ? "command"
    : expandable.has(item.name) && item.status === "completed" && item.result && result === null ? "detail" : "raw";
  return { ...item, arguments: rowArguments(item), result, deferredPayload };
}

export function presentTimelineItem(item: ConversationTimelineItem): ConversationTimelineItem {
  return item.kind === "tool" ? presentTool(item) : item;
}

export function presentTimelinePage(page: ConversationTimelinePage, target?: string, mode: "raw" | "display" = "raw"): ConversationTimelinePage {
  if (target !== undefined) {
    const raw = page.items.find(entry => entry.kind === "tool" && entry.id === target);
    const item = raw?.kind === "tool" ? redactTerminalDisplay(raw) : raw;
    if (mode === "display" && item?.kind === "tool" && item.name === "run_command") {
      const args = objectPayload(item.arguments);
      const payload = item.result && objectPayload(item.result);
      const result = payload && isRecord(payload.value) ? JSON.stringify({
        ok: payload.ok, error: payload.error,
        value: select(payload.value, "commandId", "stdout", "stderr", "exitCode", "status", "startedAt", "completedAt",
          "mode", "timedOut", "truncated", "workingDirectory", "terminal"),
      }) : item.result;
      return { items: [{ ...item, arguments: JSON.stringify(select(args ?? {}, "command")), result }],
        nextBeforeSequence: null, hasMore: false };
    }
    return {
      items: item ? [item] : [],
      nextBeforeSequence: null,
      hasMore: false,
    };
  }
  return { ...page, items: page.items.map(presentTimelineItem) };
}
