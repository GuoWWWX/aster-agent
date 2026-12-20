import type { NotificationBanner } from "../../shared/notification-banner.js";
import type { Notice, NoticeCard } from "./conversation-notice.js";

// Chinese and emoji occupy more horizontal space than most Latin characters.
function units(text: string): number {
  let width = 0;
  for (const char of text) width += char.codePointAt(0)! > 255 ? 2 : 1;
  return width;
}

export function bannerContent(id: string, notice: Notice, card: NoticeCard, step: number): Omit<NotificationBanner, "theme" | "logo"> {
  const { target } = notice;
  const base = {
    id, title: notice.title.replace(/\s+/gu, " ").trim() || "对话", summary: card.body,
    options: card.buttons.map(({ label, action }) =>
      action === "answer" || action === "more" ? { label } : { label, icon: action }),
  };
  if (target.kind === "result") return { ...base, badge: "已完成", tone: "result", reply: "回复此对话" };
  if (target.kind !== "question") return { ...base, badge: "待审批", tone: "approval" };

  const prompts = target.question.questions;
  const prompt = prompts[step]!;
  const badge = prompts.length > 1 ? `待回答 · ${prompts.length} 个问题` : "待回答";
  // Never ask the user to decide from a clipped question, a partial option list or
  // a notification that has lost the explanation distinguishing the options.
  const openInChat = prompts.length > 1 || units(prompt.question) > 84 || prompt.options.length > 3
    || prompt.options.some(option => option.description?.trim() || units(option.label) > 24)
    || units(prompt.options.map(o => o.label).join("")) > 32;
  if (openInChat) return { ...base, badge, tone: "question", options: [], details: "查看并回答" };
  return { ...base, badge, tone: "question", reply: card.reply ?? "输入回答" };
}
