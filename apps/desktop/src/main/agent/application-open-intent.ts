import type { ModelMessage, ModelTurnResult } from "@agent/core";
import type { SendConversationMessageInput } from "@agent/protocol";
import { z } from "zod";

export type ApplicationOpenIntent = { action: "open_application"; applicationName: string; desktop?: "virtual" };

const directOpen = /^(?:请(?:帮我)?|帮我)?\s*(?:(在(?:虚拟)?副屏(?:中|里|上)?|在这里面|在这里)\s*)?(?:打开|启动)\s*(?:"([^"\r\n]+)"|“([^”\r\n]+)”|([\p{L}\p{N}][\p{L}\p{N}._+-]*))\s*[。！!]?$/u;
const explicitEnglish = /^open\s+(?:"([^"\r\n]+)"|([\p{L}\p{N}][\p{L}\p{N} ._+-]*?))\s+on the virtual display[.!]?$/iu;

export function explicitApplicationOpen(input: SendConversationMessageInput): ApplicationOpenIntent | undefined {
  if (input.attachmentIds?.length || input.referencedConversationIds?.length || input.referencedProjectPaths?.length
    || input.teamCollaborationInstanceId) return;
  const match = directOpen.exec(input.content);
  const english = match ? null : explicitEnglish.exec(input.content);
  const name = (match?.[2] ?? match?.[3] ?? match?.[4] ?? english?.[1] ?? english?.[2])?.trim();
  if (!name || name.length > 120 || !/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]*$/u.test(name)
    || /(?:然后|并且|并打开|以后|之前|了吗|不会|看看|检查|查看|测试|文件夹|这个|那个|怎么|为什么|能否)|(?:^| )and(?: |$)/iu.test(name)) return;
  const virtual = Boolean(english || match?.[1]?.includes("副屏"));
  return { action: "open_application", applicationName: name, ...(virtual ? { desktop: "virtual" } : {}) };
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
