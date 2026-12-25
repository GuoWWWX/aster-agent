import type { ConversationMessageItem, ConversationToolItem } from "@agent/protocol";
import { expect, it } from "vitest";
import { explicitApplicationOpen, isExplicitApplicationRetry, resolveApplicationOpenRetry } from "./application-open-intent.js";

const conversationId = "11111111-1111-4111-8111-111111111111";
const otherConversationId = "22222222-2222-4222-8222-222222222222";

it.each([
  ["打开QQ", "QQ", undefined],
  ["在这里面打开QQ", "QQ", undefined],
  ["帮我在副屏打开一下QQ", "QQ", "virtual"],
  ["请在虚拟副屏中打开 QQ。", "QQ", "virtual"],
  ["请在副屏里面打开 QQ", "QQ", "virtual"],
  ["在副屏中帮我打开QQ", "QQ", "virtual"],
  ["打开QQ吧", "QQ", undefined],
  ["打开 Visual Studio Code", "Visual Studio Code", undefined],
  ['open "QQ" on the virtual display', "QQ", "virtual"],
])("recognizes an explicit open: %s", (content, applicationName, desktop) => {
  expect(explicitApplicationOpen({ content, conversationId })).toEqual({
    action: "open_application", applicationName, ...(desktop ? { desktop } : {}),
  });
});

it.each([
  "QQ 装了吗", "打开 QQ 吗？", "不要打开 QQ", "为什么打不开QQ", "打开 QQ 然后截图",
  "打开QQ并打开微信", "打开 C:\\QQ.exe", "打开 QQ.exe --argument", "打开文件", '打开 "README.md"',
  "打开QQ后别登录", "打开QQ后登录", "打开QQ不登录", "打开QQ\n启动微信", "打开QQ和微信吧", "能打开QQ吗",
])("leaves other requests in normal chat: %s", content => {
  expect(explicitApplicationOpen({ content, conversationId })).toBeUndefined();
});

const createdAt = "2026-12-25T00:00:00.000Z";
function message(runId: string, content: string, role: "user" | "assistant" = "user"): ConversationMessageItem {
  return { id: runId + role, conversationId, runId, kind: "message", role, content, createdAt,
    status: "completed", attachments: [], modelId: null };
}

function tool(runId: string, action: string, status: ConversationToolItem["status"], result: unknown = null): ConversationToolItem {
  return { id: runId + action, conversationId, runId, kind: "tool", name: "computer_use", createdAt, status, batchId: null,
    arguments: JSON.stringify({ action }), result: JSON.stringify(result), diff: null };
}

const qq = { id: "33333333-3333-4333-8333-333333333333", name: "QQ", authorized: false };
const original = message("original", "在副屏中帮我打开QQ");
const retry = message("retry", "再试一下");
const current = message("new", "再试一下");
const list = (runId: string, applications: readonly unknown[]) =>
  tool(runId, "list", "completed", { ok: true, value: { applications } });

it("keeps the original user's target and placement through adjacent explicit retries", () => {
  expect(resolveApplicationOpenRetry([
    original, list("original", []), message("original", "打开不相关的软件", "assistant"),
    retry, list("retry", [{ ...qq, runningInBackground: true }]), current,
  ], current, () => true)).toEqual({ action: "open_application", applicationName: "QQ", desktop: "virtual" });
});

it.each([
  { name: "a query", items: [message("original", "QQ 安装了吗"), list("original", [qq])] },
  { name: "instructions from an assistant", items: [message("original", "看看已安装软件"),
    message("original", "在副屏打开QQ", "assistant"), list("original", [qq])] },
  { name: "a successful launch", items: [original, list("original", [qq]), tool("original", "launch", "completed")] },
  { name: "denied access", items: [original, list("original", [qq]), tool("original", "open_application", "rejected")] },
  { name: "cancelled access", items: [original, list("original", [qq]), tool("original", "open_application", "cancelled")] },
  { name: "an explicit cancellation message", items: [original, list("original", [qq]), message("cancel", "不用了，取消")] },
  { name: "another application", items: [original, list("original", [qq]), message("new-goal", "打开微信"), list("new-goal", [qq])] },
  { name: "an ambiguous exact match", items: [original, list("original", [qq, { ...qq, id: otherConversationId }])] },
  { name: "an already authorized app", items: [original, list("original", [{ ...qq, authorized: true }])] },
  { name: "missing evidence", items: [original, list("original", [])] },
  { name: "a mismatched conversation", items: [{ ...original, conversationId: otherConversationId }, list("original", [qq])] },
  { name: "a different operation in the prior turn", items: [original, list("original", [qq]), tool("original", "click", "completed")] },
])("does not replay after $name", ({ items }) => {
  expect(resolveApplicationOpenRetry([...items, current], current, () => true)).toBeUndefined();
});

it("requires an eligible plain retry and a completed standalone historical turn", () => {
  expect(isExplicitApplicationRetry({ content: "再试一下", conversationId })).toBe(true);
  expect(isExplicitApplicationRetry({ content: "再试一下 QQ", conversationId })).toBe(false);
  expect(isExplicitApplicationRetry({ content: "再试一下", conversationId, referencedConversationIds: [otherConversationId] })).toBe(false);
  expect(resolveApplicationOpenRetry([original, list("original", [qq]), current], current, () => false)).toBeUndefined();
});
