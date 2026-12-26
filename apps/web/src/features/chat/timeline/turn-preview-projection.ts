import type { ConversationTimelineItem, ConversationToolItem } from "@agent/protocol";
import type { PreviewTile } from "../../display/turn-previews.js";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";

const sources = new Set(["computer_use", "browser_control", "local_browser_control"]);

function legacy(tool: ConversationToolItem): PreviewTile | undefined {
  const source = tool.name;
  if (source !== "computer_use" && source !== "browser_control" && source !== "local_browser_control") return;
  try {
    const args = JSON.parse(tool.arguments) as { action?: string; url?: string };
    if (typeof args.action !== "string" || /_group$|^group_tabs$|^close_tabs$/u.test(args.action) || ["status", "list", "displays", "clear_annotations"].includes(args.action)) return;
    const info: PreviewTile = { source, runId: tool.runId, action: args.action, toolId: tool.id,
      updatedAt: tool.createdAt, pending: tool.status === "running", ended: tool.status !== "running" };
    if (args.url) info.domain = new URL(args.url).hostname;
    return info;
  } catch { return; }
}

export function groupPreviews(items: readonly ConversationTimelineItem[], display: readonly TimelineDisplayItem[]) {
  const result = new Map<string, PreviewTile[]>();
  if (!items.some(item => item.kind === "tool" && (item.controlPreview || sources.has(item.name)))) return result;
  const replies = new Map<string, string>();
  const activity = new Map<string, string>();
  for (const item of display) {
    if (item.kind === "message" && item.role === "assistant") {
      if (item.runId) replies.set(item.runId, item.id);
      for (const part of item.continuationMessages ?? []) if (part.runId) replies.set(part.runId, item.id);
    }
    if (item.kind === "run_activity") for (const run of item.runIds) activity.set(run, item.id);
    if (item.kind === "tool_batch") for (const tool of item.tools) activity.set(tool.runId, item.id);
    if (item.kind === "tool") activity.set(item.runId, item.id);
  }
  const runs = new Map<string, Map<string, PreviewTile>>();
  for (const item of items) {
    if (item.kind !== "tool" || item.status === "awaiting_approval" || item.status === "rejected") continue;
    const preview = item.controlPreview ?? legacy(item);
    if (!preview) continue;
    const entries = runs.get(item.runId) ?? new Map<string, PreviewTile>();
    const last = entries.get(preview.source);
    if (last && item.status === "running") continue;
    entries.set(preview.source, preview.domain || !last?.domain || (preview.browserId && preview.browserId !== last.browserId) ? preview : { ...preview, domain: last.domain });
    runs.set(item.runId, entries);
  }

  for (const [run, entries] of runs) {
    const list = [...entries.values()].sort((a, b) => Number(b.source === "computer_use") - Number(a.source === "computer_use"));
    const anchor = replies.get(run) ?? activity.get(run);
    if (!anchor) continue;
    const combined = new Map(result.get(anchor)?.map(entry => [entry.source, entry]));
    for (const entry of list) combined.set(entry.source, entry);
    result.set(anchor, [...combined.values()]);
  }
  return result;
}
