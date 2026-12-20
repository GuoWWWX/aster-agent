import type { ConversationTimelineItem } from "@agent/protocol";
import { parseToolPayload, parseToolValue } from "../tools/tool-result-payload.js";
import { fileNameFromPath } from "../tools/workspace-tool-result-model.js";

type Anchor = {
  continuationMessages?: readonly { runId: string | null }[];
  id: string;
  runId?: string | null;
  runIds?: readonly string[];
};

export type OfficeDocumentDelivery = {
  fileName: string;
  path: string;
  projectId: string | null;
  runId: string;
  toolId: string;
};

const OFFICE_EXTENSION_RE = /\.(?:docx|xlsx|pptx)$/iu;

function extractOfficeTargets(rawArguments: string, rawResult: string | null): {
  paths: string[];
  projectId: string | null;
} | null {
  const args = parseToolPayload(rawArguments);
  const value = rawResult === null ? null : parseToolValue(rawResult);
  const paths: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidate: unknown): void => {
    if (typeof candidate !== "string") return;
    const trimmed = candidate.trim();
    if (!OFFICE_EXTENSION_RE.test(trimmed)) return;
    const key = trimmed.replaceAll("\\", "/");
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(trimmed);
  };

  if (Array.isArray(value?.outputs)) {
    for (const entry of value.outputs) {
      if (entry !== null && typeof entry === "object" && "path" in entry) {
        pushCandidate((entry as { path?: unknown }).path);
      }
    }
  }
  pushCandidate(value?.path);
  pushCandidate(args?.path);
  if (paths.length === 0 && Array.isArray(args?.outputs)) {
    for (const entry of args.outputs) pushCandidate(entry);
  }
  if (paths.length === 0) return null;

  const projectId = typeof value?.projectId === "string" && value.projectId.length > 0
    ? value.projectId
    : null;
  return {
    paths,
    projectId,
  };
}

const officeTargetsByItem = new WeakMap<ConversationTimelineItem, ReturnType<typeof extractOfficeTargets>>();

/** Collects completed Word/Excel/PPT deliverables anchored to each run's final response. */
export function officeDocumentDeliveries(
  timeline: readonly ConversationTimelineItem[],
  anchors: readonly Anchor[],
): ReadonlyMap<string, OfficeDocumentDelivery[]> {
  const result = new Map<string, OfficeDocumentDelivery[]>();
  const seenKeyByAnchor = new Map<string, Set<string>>();

  for (const item of timeline) {
    if (
      item.kind !== "tool"
      || item.status !== "completed"
      || item.runId === null
      || (
        item.name !== "office_write_document"
        && item.name !== "office_edit_document"
        && item.name !== "office_run_script"
        && item.name !== "write_file"
      )
    ) {
      continue;
    }
    let extracted = officeTargetsByItem.get(item);
    if (extracted === undefined) {
      extracted = extractOfficeTargets(item.arguments, item.result);
      officeTargetsByItem.set(item, extracted);
    }
    if (extracted === null) continue;

    const anchor = anchors.findLast(
      (candidate) =>
        candidate.runId === item.runId
        || candidate.runIds?.includes(item.runId)
        || candidate.continuationMessages?.some((message) => message.runId === item.runId),
    );
    if (anchor === undefined) continue;

    let seen = seenKeyByAnchor.get(anchor.id);
    if (seen === undefined) {
      seen = new Set<string>();
      seenKeyByAnchor.set(anchor.id, seen);
    }
    const items = result.get(anchor.id) ?? [];
    for (const targetPath of extracted.paths) {
      const normalizedKey = `${item.runId}:${targetPath.replaceAll("\\", "/")}`;
      const nextDelivery: OfficeDocumentDelivery = {
        fileName: fileNameFromPath(targetPath),
        path: targetPath,
        projectId: extracted.projectId,
        runId: item.runId,
        toolId: item.id,
      };
      if (seen.has(normalizedKey)) {
        const index = items.findIndex(
          (entry) => `${entry.runId}:${entry.path.replaceAll("\\", "/")}` === normalizedKey,
        );
        if (index >= 0) items[index] = nextDelivery;
        continue;
      }
      seen.add(normalizedKey);
      items.push(nextDelivery);
    }
    result.set(anchor.id, items);
  }
  return result;
}
