import { relativeProjectPathSchema } from "@agent/protocol";
import type { ActivityView, SettingsSection } from "./workbench-ui-store.js";
import { MAX_SPLIT_PANES, type WorkbenchSplitLayout } from "../features/chat/workbench-split/types.js";

const key = "aster.workbench.session.v1";
const activities: ActivityView[] = ["conversations", "settings", "schedules", "display", "team", "tasks"];
const sections: SettingsSection[] = ["accounts", "about", "general", "models", "reasoning", "agents", "memory", "mcp",
  "skills", "plugins", "permissions", "browser", "computer-use", "terminal", "voice", "sounds", "archived", "appearance"];

type LastFile = { conversationId: string; projectId: string; path: string; mode: "preview" | "split" | "source" };
type Session = {
  activity: ActivityView;
  settingsSection: SettingsSection;
  projectId: string | null;
  conversationId: string | null;
  teamChatId: string | null;
  layout: WorkbenchSplitLayout;
  file?: LastFile;
};

function id(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validLayout(value: unknown): value is WorkbenchSplitLayout {
  const panes = new Set<string>();
  function validNode(node: unknown, depth: number): boolean {
    if (!record(node) || depth > MAX_SPLIT_PANES) return false;
    const item = node.kind === "pane" ? node.pane : node;
    if (!record(item) || !id(item.id) || typeof item.weight !== "number" || !Number.isFinite(item.weight) || item.weight <= 0) return false;
    if (node.kind === "split") {
      return (node.direction === "horizontal" || node.direction === "vertical") && Array.isArray(node.children)
        && node.children.length >= 2 && node.children.every(child => validNode(child, depth + 1));
    }
    if (node.kind !== "pane" || panes.has(item.id) || !record(item.tabs)) return false;
    panes.add(item.id);
    const { ids, previewId } = item.tabs;
    return Array.isArray(ids) && ids.every(id) && new Set(ids).size === ids.length
      && (previewId === null || (id(previewId) && ids.includes(previewId))) && (item.activeTabId === null || (id(item.activeTabId) && ids.includes(item.activeTabId)));
  }
  return record(value) && id(value.focusedPaneId) && validNode(value.root, 1)
    && panes.size <= MAX_SPLIT_PANES && panes.has(value.focusedPaneId);
}

export function readWorkbenchSession(): Session | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > 256_000) return null;
    const saved: unknown = JSON.parse(raw);
    if (!record(saved) || !validLayout(saved.layout)) return null;
    const activity = activities.find(entry => entry === saved.activity);
    const settingsSection = sections.find(entry => entry === saved.settingsSection);
    const { projectId, conversationId, teamChatId } = saved;
    if (!activity || !settingsSection || (projectId !== null && !id(projectId))
      || (conversationId !== null && !id(conversationId)) || (teamChatId !== null && !id(teamChatId))) return null;
    const session = { activity, settingsSection, projectId, conversationId, teamChatId, layout: saved.layout };
    const file = saved.file;
    if (activity === "conversations" && conversationId && teamChatId === null && record(file)
      && file.conversationId === conversationId && id(file.projectId) && (file.projectId === conversationId || file.projectId === projectId)
      && (file.mode === "preview" || file.mode === "source" || file.mode === "split")) {
      const path = relativeProjectPathSchema.safeParse(file.path);
      if (path.success && path.data) return { ...session, file: { path: path.data, projectId: file.projectId, conversationId, mode: file.mode } };
    }
    return session;
  } catch { return null; }
}

// Restore only navigation identifiers. Live data and authorization come from the current catalogs.
export const startupSession = readWorkbenchSession();

let lastFile = startupSession?.file;
let navigation: Session | undefined;
let lastSnapshot = "";

export function rememberSidebarFile(file: LastFile | undefined): void {
  if (lastFile?.path === file?.path && lastFile?.mode === file?.mode && lastFile?.conversationId === file?.conversationId
    && lastFile?.projectId === file?.projectId) return;
  lastFile = file;
  if (navigation) saveWorkbenchSession(navigation);
}

export function saveWorkbenchSession(session: Session): void {
  navigation = session;
  try {
    const snapshot = JSON.stringify({ ...session, file: lastFile?.conversationId === session.conversationId ? lastFile : undefined });
    if (snapshot === lastSnapshot) return;
    localStorage.setItem(key, snapshot);
    lastSnapshot = snapshot;
  }
  catch { /* Storage can be disabled. Navigation must still work. */ }
}
