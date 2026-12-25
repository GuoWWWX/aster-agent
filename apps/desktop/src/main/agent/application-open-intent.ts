import type { ModelMessage, ModelTurnResult } from "@agent/core";
import type { ConversationMessageItem, ConversationTimelineItem, SendConversationMessageInput } from "@agent/protocol";
import { z } from "zod";
import { selectApplicationToOpen } from "../computer-use/open-application.js";

export type ApplicationOpenIntent = { action: "open_application"; applicationName: string; desktop?: "virtual" };

const directOpen = /^(?:请[ \t]*)?(?:帮我[ \t]*)?(?:(在(?:虚拟)?副屏(?:里面|中|里|上)?|在这里面|在这里)[ \t]*(?:帮我[ \t]*)?)?(?:打开|启动)[ \t]*(?:一下[ \t]*)?(?:"([^"\r\n]+)"|“([^”\r\n]+)”|([\p{L}\p{N}][\p{L}\p{N} ._()+-]*?))(?:[ \t]*(?:一下|吧))?[ \t]*[。！!]?$/u;
const explicitEnglish = /^open[ \t]+(?:"([^"\r\n]+)"|([\p{L}\p{N}][\p{L}\p{N} ._()+-]*?))[ \t]+on the virtual display[.!]?$/iu;
const explicitRetry = /^(?:请[ \t]*)?(?:再试(?:一下|一次|一遍)?|重试(?:一下|一次|一遍)?)[ \t]*[。！!]?$/u;
const genericTarget = /^(?:应用(?:程序)?|软件|程序|游戏|窗口|文件(?:夹)?|文档|目录|附件|网页|网站|图片|视频|链接|安装包|设置页|项目|(?:the )?(?:app|application|program|file|folder|document|window|browser))$/iu;
const otherInstruction = /(?:然后|接着|并且|同时|或者|还是|[A-Za-z0-9] *(?:和|与)| (?:和|与) |以后|之前|之后|后(?:[再就别不]|点|登录|输入|发送|截图|关闭|查看)|(?:并|别|不)(?:打开|启动|登录|发送|截图|关闭|查看|输入)|了吗|(?:吗|呢)$|帮我|给我|看看|怎么|为什么|能否|可以|这个|那个)|\b(?:and|or|then|after|before)\b/iu;

function plainMessage(input: SendConversationMessageInput): boolean {
  return !input.attachmentIds?.length && !input.referencedConversationIds?.length
    && !input.referencedProjectPaths?.length && !input.teamCollaborationInstanceId;
}

function parseApplicationOpen(content: string): ApplicationOpenIntent | undefined {
  const match = directOpen.exec(content.trim());
  const english = match ? null : explicitEnglish.exec(content.trim());
  const name = (match?.[2] ?? match?.[3] ?? match?.[4] ?? english?.[1] ?? english?.[2])?.trim();
  if (!name || name.length > 120 || !/^[\p{L}\p{N}][\p{L}\p{N} _()+-]*(?:\.exe)?$/iu.test(name)
    || name.includes("--") || genericTarget.test(name) || otherInstruction.test(name)) return;
  const virtual = Boolean(english || match?.[1]?.includes("副屏"));
  return { action: "open_application", applicationName: name, ...(virtual ? { desktop: "virtual" } : {}) };
}

export function explicitApplicationOpen(input: SendConversationMessageInput): ApplicationOpenIntent | undefined {
  if (plainMessage(input)) return parseApplicationOpen(input.content);
}

export function isExplicitApplicationRetry(input: SendConversationMessageInput): boolean {
  return plainMessage(input) && explicitRetry.test(input.content.trim());
}

export const APPLICATION_RETRY_HISTORY_LIMIT = 24;

const readOnlyComputerAction = z.object({ action: z.enum(["status", "displays", "list"]) });
const listResult = z.object({
  ok: z.literal(true),
  value: z.object({
    applications: z.array(z.object({ id: z.uuid(), name: z.string(), shortcut: z.string().optional(), authorized: z.boolean() })),
  }),
});

function parseToolJson(text: string | null): unknown {
  try { return JSON.parse(text ?? "null"); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

export function resolveApplicationOpenRetry(
  items: readonly ConversationTimelineItem[],
  current: ConversationMessageItem,
  isCompletedPlainTurn: (runId: string, message: ConversationMessageItem) => boolean,
): ApplicationOpenIntent | undefined {
  if (items.at(-1)?.id !== current.id) return;

  // Walk adjacent user turns only. Use assistant rows for run continuity, never for intent or evidence.
  let latestList: string | null | undefined;
  let end = items.length - 1;
  const seenRuns = new Set([current.runId]);
  while (end > 0) {
    const index = items.findLastIndex((item, position) => position < end && item.kind === "message" && item.role === "user");
    const message = items[index];
    if (message?.kind !== "message" || message.runId === null || message.conversationId !== current.conversationId
      || message.status !== "completed" || message.groupSource || message.attachments.length > 0
      || seenRuns.has(message.runId)) return;

    const intent = parseApplicationOpen(message.content);
    if ((!intent && !explicitRetry.test(message.content.trim())) || !isCompletedPlainTurn(message.runId, message)) return;
    seenRuns.add(message.runId);

    for (const item of items.slice(index + 1, end).reverse()) {
      if (item.runId !== message.runId || item.conversationId !== current.conversationId || item.status !== "completed") return;
      if (item.kind === "message" || (item.kind === "tool" && item.name === "load_skill")) continue;
      if (item.kind !== "tool" || item.name !== "computer_use") return;
      const command = readOnlyComputerAction.safeParse(parseToolJson(item.arguments));
      if (!command.success) return;
      if (command.data.action === "list" && latestList === undefined) latestList = item.result;
    }

    if (intent) {
      const listing = listResult.safeParse(parseToolJson(latestList ?? null));
      if (!listing.success) return;
      const applications = listing.data.value.applications;
      const selected = selectApplicationToOpen(intent.applicationName, applications);
      if (selected.ok && applications.some(app => app.id === selected.command.applicationId && !app.authorized)) return intent;
      return;
    }
    end = index;
  }
}

const openResult = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  value: z.object({ launched: z.boolean().optional(), reused: z.boolean().optional(), placement: z.string().optional() }).optional(),
});

export function applicationOpenTurn(
  intent: ApplicationOpenIntent, toolCallId: string, turn: number, messages: readonly ModelMessage[],
): ModelTurnResult {
  if (turn === 0) {
    return { content: "", finishReason: "tool_calls", toolCalls: [
      { id: toolCallId, name: "computer_use", arguments: JSON.stringify(intent) },
    ] };
  }

  const output = messages.findLast((message) => message.role === "tool" && message.toolCallId === toolCallId);
  let content = "打开应用未成功。请查看这轮对话的工具记录。";
  try {
    const result = openResult.safeParse(JSON.parse(output?.content ?? "null"));
    if (result.success) {
      const { ok, error, value } = result.data;
      if (!ok && error) content = error;
      else if (ok && value?.placement === "secondary") content = value.reused
        ? "已将现有应用窗口移到副屏。" : "已打开应用，并确认窗口在副屏。";
      else if (ok && (value?.placement === "unconfirmed" || intent.desktop === "virtual")) content =
        "已处理打开请求，暂未确认有可用窗口出现在副屏。";
      else if (ok && value?.launched) content = "已发出打开应用的请求。";
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return { content, finishReason: "stop", toolCalls: [] };
}
