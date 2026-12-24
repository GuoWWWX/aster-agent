import { z } from "zod";

export const planRevision = z.number().int().positive().max(999999);
export const planMarkdown = z.string().trim().min(1).max(32000);
const owner = { conversationId: z.string().uuid(), planId: z.string().uuid() };
export const conversationPlanRequestSchema = z.discriminatedUnion("action", [
  z.object({ ...owner, action: z.literal("read"), revision: planRevision.optional() }).strict(),
  z.object({ ...owner, action: z.literal("save"), expectedRevision: planRevision, markdown: planMarkdown }).strict(),
]);
export const conversationPlanSchema = z.object({
  ...owner, revision: planRevision, latestRevision: planRevision, title: z.string().max(160),
  deliveredRevision: planRevision.optional(), markdown: planMarkdown, status: z.enum(["draft", "running", "paused", "completed"]),
  completed: z.number().int().nonnegative(), total: z.number().int().nonnegative(),
});
export type ConversationPlan = z.infer<typeof conversationPlanSchema>;
export type ConversationPlanRequest = z.infer<typeof conversationPlanRequestSchema>;

export const planPath = (id: string, revision: number) => `@plans/${id}/v${revision}.md`;
export function parsePlanPath(path: string) {
  const match = /^@plans\/([\da-f-]{36})\/v([1-9]\d{0,5})\.md$/u.exec(path);
  return match && z.string().uuid().safeParse(match[1]).success
    ? { planId: match[1]!, revision: Number(match[2]) } : null;
}
export function planTitle(markdown: string) {
  return markdown.split(/\r?\n/u)[0]?.replace(/^#+\s*/u, "").replace(/[\[\]<>]/gu, "").trim().slice(0, 100) || "任务计划";
}
export function planLink(plan: Pick<ConversationPlan, "title" | "planId" | "revision">) {
  return `[${plan.title}](${planPath(plan.planId, plan.revision)})`;
}
export function parsePlanLink(content: string) {
  const match = /^\[([^\]\n]{1,160})\]\((@plans\/[^)]+)\)$/u.exec(content.trim());
  const parsed = match && parsePlanPath(match[2]!);
  return parsed ? { ...parsed, title: match![1]! } : null;
}
