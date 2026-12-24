import type { AgentClient } from "@agent/client";
import { parsePlanPath, type ConversationPlan, type ProjectFile } from "@agent/protocol";
import type { ProjectFileTab } from "./sidebar-workspace-types.js";

const prefix = "@aster-plans/";
export const planSaved = "aster:conversation-plan-saved";
const pending = new Set<string>();
type PlanFile = ProjectFile & { plan: ConversationPlan };

export function planTabPath(owner: string, id: string, revision: number, title: string) {
  const name = title.replace(/[\\/:*?"<>|]/gu, "-").replace(/\.md$/iu, "").trim();
  return `${prefix}${owner}/${id}/v${revision}/${name || "计划"}.md`;
}
export function parsePlanTab(path: string) {
  if (!path.startsWith(prefix)) return null;
  const [, conversationId, id, version, name, more] = path.split("/");
  if (!conversationId || !/^[a-f\d-]{36}$/u.test(conversationId) || !name?.endsWith(".md") || more) return null;
  const ref = parsePlanPath(`@plans/${id}/${version}.md`);
  return ref && { conversationId, ...ref };
}
export function filePlan(file: ProjectFile | null | undefined): ConversationPlan | undefined {
  return (file as PlanFile | null | undefined)?.plan;
}
export function planHasChanges(plan: ConversationPlan) { return pending.has(plan.planId); }
export function markPlanDirty(plan: ConversationPlan, value: boolean) {
  if (value) pending.add(plan.planId);
  else pending.delete(plan.planId);
}
function projectFile(tab: ProjectFileTab, plan: ConversationPlan): PlanFile {
  return { plan, path: tab.path, name: tab.name, projectId: tab.projectId, isBinary: false, truncated: false,
    byteLength: new TextEncoder().encode(plan.markdown).byteLength, content: plan.markdown };
}
export async function readPlanTab(client: AgentClient, tab: ProjectFileTab, ref: NonNullable<ReturnType<typeof parsePlanTab>>) {
  const plan = await client.conversationPlan({ action: "read", ...ref });
  return projectFile(tab, plan);
}
export async function savePlanTab(client: AgentClient, tab: ProjectFileTab, plan: ConversationPlan, markdown: string) {
  if (plan.revision !== plan.latestRevision) throw new Error("历史计划只可查看，请打开最新版。");
  const next = await client.conversationPlan({ action: "save", conversationId: plan.conversationId,
    planId: plan.planId, expectedRevision: plan.revision, markdown });
  window.dispatchEvent(new CustomEvent(planSaved, { detail: next }));
  return projectFile(tab, next);
}
