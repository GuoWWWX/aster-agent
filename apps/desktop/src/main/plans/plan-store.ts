import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { conversationPlanSchema, parsePlanPath, planMarkdown, planRevision, planTitle,
  type ConversationPlan, type ConversationTaskList } from "@agent/protocol";
import type { ThreadLog } from "../storage/thread-log.js";

const idSchema = z.string().uuid();
const headSchema = z.object({
  revision: planRevision, deliveredRevision: planRevision.optional(), status: conversationPlanSchema.shape.status,
  steps: z.array(z.object({ title: z.string(), status: z.string(), description: z.string().nullable() })).max(20),
});
type Head = z.infer<typeof headSchema>;

// Writes of bounded local documents are serialized by the main process. Publish
// a revision only after its file is durable enough to read via the new head.
function publish(file: string, content: string) {
  const temp = file + "." + randomUUID() + ".tmp";
  writeFileSync(temp, content, { flag: "wx", encoding: "utf8", flush: true });
  renameSync(temp, file);
}
function ensureDirectory(dir: string, create: boolean) {
  if (create && !existsSync(dir)) mkdirSync(dir);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error("无效的计划目录");
}
function read(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("计划文件不可用");
  return readFileSync(file, "utf8");
}

export class PlanStore {
  constructor(private readonly logs: Pick<ThreadLog, "getPath">) {}

  private directory(conversationId: string, planId?: string, create = false): string {
    const owner = path.dirname(this.logs.getPath(idSchema.parse(conversationId)));
    const root = path.join(owner, "plans");
    ensureDirectory(owner, false);
    ensureDirectory(root, create);
    if (!planId) return root;
    const dir = path.join(root, idSchema.parse(planId));
    ensureDirectory(dir, create);
    return dir;
  }

  current(conversationId: string): string | undefined {
    const file = path.join(this.directory(conversationId), "current");
    return existsSync(file) ? idSchema.parse(read(file).trim()) : undefined;
  }

  head(conversationId: string, planId: string): Head {
    return headSchema.parse(JSON.parse(read(path.join(this.directory(conversationId, planId), "head.json"))));
  }

  get(conversationId: string, planId: string, version?: number): ConversationPlan {
    const head = this.head(conversationId, planId);
    const revision = planRevision.parse(version ?? head.revision);
    if (revision > head.revision) throw new Error("计划版本不存在");
    const markdown = read(path.join(this.directory(conversationId, planId), `v${revision}.md`));
    return conversationPlanSchema.parse({ conversationId, planId, revision, latestRevision: head.revision, markdown,
      deliveredRevision: head.deliveredRevision ?? head.revision, title: planTitle(markdown), status: head.status, total: head.steps.length,
      completed: head.steps.filter(step => step.status === "completed").length });
  }

  save(conversationId: string, content: string, previous?: { planId: string; expectedRevision: number }, manual = false): ConversationPlan {
    const markdown = planMarkdown.parse(content);
    const planId = previous?.planId ?? randomUUID();
    const latest = previous ? this.get(conversationId, planId) : null;
    if (previous && previous.expectedRevision !== latest?.revision) throw new Error("计划已有新版本。当前修改已保留，请对照最新版后再保存。");
    if (latest?.markdown === markdown) return latest;
    const revision = planRevision.parse((latest?.revision ?? 0) + 1);
    const dir = this.directory(conversationId, planId, true);
    const old = latest ? this.head(conversationId, planId) : null;
    const steps = old ? rebaseSteps(old.steps, latest!.markdown, markdown, planId, revision) : [];
    publish(path.join(dir, `v${revision}.md`), markdown);
    const deliveredRevision = manual && old ? old.deliveredRevision ?? old.revision : revision;
    publish(path.join(dir, "head.json"), JSON.stringify({ revision, deliveredRevision, status: "draft", steps }));
    publish(path.join(this.directory(conversationId), "current"), planId);
    return this.get(conversationId, planId);
  }

  progress(plan: ConversationPlan, status: Head["status"], list?: ConversationTaskList | null) {
    const head = this.head(plan.conversationId, plan.planId);
    if (head.revision !== plan.revision) throw new Error("计划已修改，请重新选择要执行的版本。");
    if (list?.tasks.length) head.steps = list.tasks.map(({ title, status, description }) => ({ title, status, description }));
    head.status = status;
    publish(path.join(this.directory(plan.conversationId, plan.planId), "head.json"), JSON.stringify(head));
  }

  complete(plan: ConversationPlan, partial: boolean) {
    const head = this.head(plan.conversationId, plan.planId);
    if (head.revision !== plan.revision) return;
    head.status = partial ? "paused" : "completed";
    head.steps.forEach(step => { step.status = "completed"; });
    publish(path.join(this.directory(plan.conversationId, plan.planId), "head.json"), JSON.stringify(head));
  }

  readLines(conversationId: string, raw: string) {
    const input = z.object({ path: z.string(), startLine: z.number().int().positive().optional(),
      endLine: z.number().int().positive().optional(), lineCount: z.number().int().positive().optional() }).parse(JSON.parse(raw));
    const ref = parsePlanPath(input.path);
    if (!ref) throw new Error("计划路径无效");
    const lines = this.get(conversationId, ref.planId, ref.revision).markdown.split("\n");
    const startLine = input.startLine ?? 1;
    const endLine = Math.min(lines.length, input.endLine ?? startLine + (input.lineCount ?? 200) - 1);
    if (endLine < startLine) throw new Error("计划行号超出范围");
    return { kind: "completed" as const, isError: false, content: JSON.stringify({ ok: true, value: {
      path: input.path, startLine, endLine, totalLines: lines.length, content: lines.slice(startLine - 1, endLine).join("\n"),
    } }) };
  }
}

function rebaseSteps(steps: Head["steps"], before: string, after: string, id: string, revision: number): Head["steps"] {
  // Carry over completion only for one unambiguous unchanged source range.
  const old = before.split("\n");
  const next = "\n" + after + "\n";
  return steps.map(step => {
    let valid = false;
    const description = step.description?.replace(/(@plans\/[a-f\d-]+\/v\d+\.md)#L(\d+)(?:-L?(\d+))?/gu,
      (link: string, file: string, first: string, last?: string) => {
        const ref = parsePlanPath(file);
        if (ref?.planId !== id || ref.revision !== revision - 1) return link;
        const end = Number(last ?? first);
        if (Number(first) < 1 || end > old.length || end < Number(first)) return link;
        const text = old.slice(Number(first) - 1, end).join("\n");
        const needle = "\n" + text + "\n";
        const at = next.indexOf(needle);
        if (!text.trim() || at < 0 || next.lastIndexOf(needle) !== at) return link;
        const start = next.slice(0, at).split("\n").length;
        valid = true;
        return `@plans/${id}/v${revision}.md#L${start}-L${start + end - Number(first)}`;
      }) ?? null;
    return { ...step, status: valid && !description?.includes(`@plans/${id}/v${revision - 1}.md`) && step.status === "completed" ? "completed" : "pending", description };
  });
}
