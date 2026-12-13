import type { ConversationToolItem, UserQuestion } from "@agent/protocol";
import { isRecord } from "@agent/protocol";

export type NoticeTarget =
  | { kind: "result"; runId: string }
  | { kind: "approval"; sourceId: string; toolId: string; runId: string; allowSession: boolean }
  | { kind: "access"; requestId: string; runId: string | null }
  | { kind: "question"; question: UserQuestion };

export type Notice = { conversationId: string; title: string; body: string; target: NoticeTarget };

export type NoticeButton =
  | { label: string; action: "approve" | "deny" | "remember" | "more" }
  | { label: string; action: "answer"; answer: string };

export type NoticeCard = {
  title: string;
  body: string;
  buttons: NoticeButton[];
  reply?: string;
};

const toolNames: Record<string, string> = {
  run_command: "执行命令", write_file: "写入文件", replace_in_file: "修改文件",
  read_file: "读取文件", read_external_file: "读取工作区外文件", delete_file: "删除文件", apply_patch: "应用补丁",
  browser_control: "操作侧边浏览器", local_browser_control: "操作本机浏览器",
  computer_use: "操作电脑", web_search: "搜索网页", terminal_control: "操作终端",
};

function compact(value: string, limit: number): string {
  const clean = value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "").replace(/\s+/gu, " ").trim();
  return clean.length <= limit ? clean : clean.slice(0, limit - 1).trimEnd() + "…";
}

/** A notification can appear on a locked screen. Do not include stdin, file contents, headers or form text. */
export function approvalPreview(tool: Pick<ConversationToolItem, "name" | "arguments">): string {
  const name = Object.hasOwn(toolNames, tool.name) ? toolNames[tool.name]! : compact(tool.name, 48);
  let args: unknown;
  try { args = JSON.parse(tool.arguments); } catch { return name; }
  if (!isRecord(args)) return name;
  let detail: string | undefined;
  if (tool.name === "run_command" && typeof args.command === "string") {
    const command = args.command.trim();
    detail = /(?:password|passwd|token|cookie|secret|authorization|api[-_]?key|credential|bearer|:\/\/\S+@|--?p\s|[\r\n])/iu.test(command)
      ? "请在对话中查看完整命令" : command;
  } else if (typeof args.url === "string") {
    try { detail = new URL(args.url).hostname; } catch { /* Show only the operation. */ }
  } else {
    for (const key of ["path", "filePath", "action", "app"]) {
      const field = args[key];
      if (typeof field === "string" && field.trim()) { detail = field; break; }
    }
  }
  return detail ? name + " · " + compact(detail, 115) : name;
}

export function noticeKey(notice: Notice): string {
  const t = notice.target;
  switch (t.kind) {
    case "result": return "result:" + notice.conversationId;
    case "approval": return "approval:" + t.toolId;
    case "access": return "access:" + t.requestId;
    case "question": return "question:" + t.question.id;
  }
}

export function noticeCard(notice: Notice, step = 0, page = 0): NoticeCard {
  const { target, body } = notice;
  const title = compact(notice.title, 88) || "对话";
  if (target.kind === "result") return { title, body, buttons: [], reply: "回复此对话" };
  if (target.kind === "approval" || target.kind === "access") {
    const access = target.kind === "access";
    const buttons: NoticeButton[] = [
      { label: "拒绝", action: "deny" },
      { label: access ? "允许至停止控制" : "允许一次", action: "approve" },
    ];
    if (access || target.allowSession) {
      buttons.push({ label: access ? "始终允许此应用" : "本对话始终允许", action: "remember" });
    }
    return { title: "待审批 · " + title, body: access ? body.replace(/，点击前往授权$/u, "") : body, buttons };
  }
  const prompts = target.question.questions;
  const prompt = prompts[step]!;
  const progress = prompts.length > 1 ? ` ${step + 1}/${prompts.length}` : "";
  const buttons: NoticeButton[] = prompt.options.slice(page * 3, page * 3 + 3).map(option => ({
    label: compact(option.label, 38), action: "answer", answer: option.label,
  }));
  // Windows admits at most five actions. Reserve one for text and one for paging.
  if (prompt.options.length > 3) buttons.push({ label: page === 0 ? "更多选项" : "前 3 项", action: "more" });
  return {
    title: "待回答" + progress + " · " + title,
    body: compact(prompt.question, 280),
    reply: buttons.length ? "或输入其他答案" : "输入回答",
    buttons,
  };
}
