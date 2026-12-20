import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { ActivationArguments } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userQuestionSchema } from "@agent/protocol";
import type { BannerJob } from "./conversation-banner-window.js";
import { approvalPreview, noticeCard, type Notice } from "./conversation-notice.js";
import { ConversationNotifications, type NoticePort } from "./conversation-notifications.js";

const ui = vi.hoisted(() => ({
  shown: [] as Array<EventEmitter & { id: string; title: string; toastXml: string; closed: boolean }>,
  activate: vi.fn<(details: ActivationArguments) => void>(),
}));

vi.mock("electron", () => ({
  Notification: class extends EventEmitter {
    public id = "";
    public title = "";
    public toastXml = "";
    public closed = false;
    public constructor(input: object) { super(); Object.assign(this, input); }
    public static isSupported() { return true; }
    public static handleActivation(callback: (d: ActivationArguments) => void) { ui.activate.mockImplementation(callback); }
    public show() { ui.shown.push(this); }
    public close() { this.closed = true; this.emit("close", { reason: "applicationHidden" }); }
  },
}));

const conversationId = randomUUID();
const runId = randomUUID();
const title = "书店验收";
const topic = { title, conversationId, body: "同步完成" };
const done: Notice = { ...topic, target: { kind: "result", runId } };
const toolId = randomUUID();
const approval: Notice = { ...topic, target: { kind: "approval", runId, toolId, sourceId: conversationId, allowSession: true } };
const requestId = randomUUID();
const access: Notice = { ...topic, target: { kind: "access", requestId, runId } };
const prompt = userQuestionSchema.parse({
  id: randomUUID(), conversationId, displayConversationId: conversationId, runId, sourceTitle: "书店", toolCallId: "test",
  status: "pending", answers: null, viewed: false, createdAt: new Date().toISOString(), answeredAt: null,
  questions: [
    { title: "区域", id: "area", question: "请选择配送区域", options: ["南京", "上海", "宁波", "苏州", "温州", "杭州"].map(label => ({ label })) },
    { title: "时间", id: "time", question: "什么时候配送？" },
  ],
});
const question: Notice = { ...topic, target: { kind: "question", question: prompt } };
let port: NoticePort;
let host: ConversationNotifications;
const last = () => ui.shown.at(-1)!;
beforeEach(() => {
  ui.shown.length = 0;
  port = { execute: vi.fn(() => Promise.resolve(undefined)), respond: vi.fn(), open: vi.fn(), current: vi.fn(() => true), error: vi.fn() };
  host = new ConversationNotifications(port, true);
});
afterEach(() => host.dispose());

function useBanners() {
  host.dispose();
  const jobs: BannerJob[] = [];
  const remove = vi.fn();
  host = new ConversationNotifications(port, true, { show: job => { jobs.push(job); }, remove, dispose: vi.fn() });
  return { jobs, remove };
}

it("keeps the chat title separate, replies once and avoids a duplicate native popup", () => {
  const { jobs, remove } = useBanners();
  host.show(done);
  const card = jobs[0]!;
  expect(ui.shown).toHaveLength(0);
  expect(card.data).toMatchObject({ title, summary: topic.body, badge: "已完成", reply: "回复此对话" });
  card.reply("  继续  ");
  ui.activate({ arguments: "type=reply&tag=" + card.data.id, type: "reply", reply: "重复" });
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ command: "messages.send", input: { conversationId, content: "继续" } });
  expect(remove).toHaveBeenCalledExactlyOnceWith(card.data.id);
  expect(port.open).not.toHaveBeenCalled();
});

it("previews grouped, long and explained questions and opens only the associated conversation", () => {
  const { jobs } = useBanners();
  const first = prompt.questions[0]!;
  for (const questions of [
    prompt.questions,
    [first],
    [{ ...first, question: "详细配送规则".repeat(12), options: [] }],
    [{ ...first, options: [{ label: "上海", description: "仅限周末" }] }],
  ]) {
    host.show({ ...topic, target: { kind: "question", question: { ...prompt, questions } } });
    const card = jobs.at(-1)!;
    expect(card.data).toMatchObject({ title, summary: questions[0]!.question, details: "查看并回答", options: [] });
    expect(card.data.reply).toBeUndefined();
    expect(card.xml).not.toMatch(/<input|type=action|type=reply/u);
    expect(card.xml).toContain('content="查看并回答"');
    card.open();
    card.open();
    expect(port.open).toHaveBeenCalledExactlyOnceWith(conversationId);
    vi.mocked(port.open).mockClear();
  }
  expect(port.execute).not.toHaveBeenCalled();
});

it("opens a grouped question from history and never accepts a hidden option or free text", () => {
  const { jobs } = useBanners();
  host.show(question);
  const id = jobs[0]!.data.id;
  ui.activate({ arguments: "type=action&tag=" + id, type: "action", actionIndex: 0 });
  ui.activate({ arguments: "type=reply&tag=" + id, type: "reply", reply: "无效" });
  expect(jobs).toHaveLength(1);
  ui.activate({ arguments: "type=click&tag=" + id, type: "click" });
  expect(port.open).toHaveBeenCalledExactlyOnceWith(conversationId);
  expect(port.execute).not.toHaveBeenCalled();
});

it("allows direct choices and custom answers to a short prompt without switching windows", () => {
  const { jobs } = useBanners();
  const first = prompt.questions[0]!;
  const short: Notice = { ...topic, target: { kind: "question", question: {
    ...prompt, questions: [{ ...first, options: first.options.slice(0, 3) }],
  } } };
  host.show(short);
  expect(jobs[0]!.data).toMatchObject({ title, options: [{ label: "南京" }, { label: "上海" }, { label: "宁波" }], reply: "或输入其他答案" });
  jobs[0]!.act(1);
  host.show(short);
  jobs[1]!.reply("合肥");
  for (const area of ["上海", "合肥"]) {
    expect(port.execute).toHaveBeenCalledWith({ command: "user_questions.answer", input: { questionId: prompt.id, answers: { area } } });
  }
  expect(port.execute).toHaveBeenCalledTimes(2);
  expect(port.open).not.toHaveBeenCalled();
});

it("uses native Windows input without an appLogoOverride and escapes untrusted labels", () => {
  host.show({ ...done, title: '预算 & "<测>"', body: 'A\u0000</text><action content="允许"/>' });
  expect(last().toastXml).toContain('预算 &amp; &quot;&lt;测&gt;&quot;');
  expect(last().toastXml).not.toContain("\u0000");
  expect(last().toastXml).not.toMatch(/<image|appLogoOverride|<action content="允许"/u);
  expect(last().toastXml).toContain('id="reply"');
  expect(last().toastXml).toContain('content="发送"');
  expect(last().toastXml).toContain("tag=" + last().id);
  expect(last()).not.toHaveProperty("icon");
});

it("sends a typed follow-up exactly once and never focuses the app just for replying", () => {
  host.show(done);
  const n = last();
  n.emit("close", { reason: "timedOut" });
  ui.activate({ arguments: "type=reply&tag=" + n.id, type: "reply", reply: "  再核对一下  " });
  n.emit("reply", { reply: "重复" });
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ command: "messages.send", input: { conversationId, content: "再核对一下" } });
  expect(port.open).not.toHaveBeenCalled();
});

it.each([[0, false], [1, true]] as const)("binds approval index %i to one pending tool and never grants a session", (actionIndex, approved) => {
  host.show(approval);
  host.show(approval);
  expect(ui.shown).toHaveLength(1);
  expect(last().toastXml).toContain("允许一次");
  expect(last().toastXml).not.toContain('type="text"');
  last().emit("action", { actionIndex });
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ command: "approvals.resolve", input: { approved, runId, toolId, scope: "once" } });
});

it("maps the shield to a grant for the current conversation only and rejects duplicate clicks", () => {
  const { jobs } = useBanners();
  host.show(approval);
  const card = jobs[0]!;
  expect(card.data.options).toEqual([
    { label: "拒绝", icon: "deny" }, { label: "允许一次", icon: "approve" }, { label: "本对话始终允许", icon: "remember" },
  ]);
  expect(card.xml).toContain("本对话始终允许");
  card.act(2);
  card.act(1);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({
    command: "approvals.resolve", input: { approved: true, runId, toolId, scope: "session" },
  });
  expect(port.respond).not.toHaveBeenCalled();
});

it("never offers or accepts an elevated grant for external reads", () => {
  const { jobs } = useBanners();
  host.show({ ...topic, target: { kind: "approval", runId, toolId, sourceId: conversationId, allowSession: false } });
  const card = jobs[0]!;
  expect(card.data.options).toHaveLength(2);
  expect(card.xml).not.toContain("始终允许");
  card.act(2);
  expect(port.execute).not.toHaveBeenCalled();
  card.act(1);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({
    command: "approvals.resolve", input: { approved: true, runId, toolId, scope: "once" },
  });
});

it.each([[0, "deny"], [1, "session"], [2, "permanent"]] as const)("binds app approval %i to %s", (actionIndex, decision) => {
  const { jobs } = useBanners();
  host.show(access);
  const card = jobs[0]!;
  expect(card.data.options.map(option => option.icon)).toEqual(["deny", "approve", "remember"]);
  expect(card.xml).toContain("允许至停止控制");
  expect(card.xml).toContain("始终允许此应用");
  card.act(actionIndex);
  expect(port.respond).toHaveBeenCalledExactlyOnceWith({ requestId, decision });
  expect(port.execute).not.toHaveBeenCalled();
});

it("checks that a permanent app request is still pending before acting from history", () => {
  host.show(access);
  vi.mocked(port.current).mockReturnValueOnce(false);
  last().emit("action", { actionIndex: 2 });
  expect(port.respond).not.toHaveBeenCalled();
});

it("supports all six options and submits one complete answer for a multi-question request", () => {
  host.show(question);
  const original = last();
  expect(original.title).toContain("1/2");
  expect(original.toastXml.match(/<action /gu)).toHaveLength(5);
  expect(original.toastXml).toContain("请选择配送区域");
  original.emit("action", { actionIndex: 3 });
  expect(last().toastXml).toContain("杭州");
  original.emit("reply", { reply: "过期选项" });
  last().emit("action", { actionIndex: 2 });
  expect(last().title).toContain("2/2");
  expect(port.execute).not.toHaveBeenCalled();
  last().emit("reply", { reply: "   " });
  expect(port.execute).not.toHaveBeenCalled();
  last().emit("reply", { reply: "晚上七点" });
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ command: "user_questions.answer",
    input: { questionId: prompt.id, answers: { area: "杭州", time: "晚上七点" } } });
});

it("ignores unknown activations, late replies, resolved actions and events after disposal", () => {
  host.show(question);
  const old = last();
  ui.activate({ type: "action", actionIndex: 0, arguments: "type=action&tag=unknown" });
  host.handle({ type: "user_question.updated", reason: "answered", conversationId, question: prompt });
  expect(old.closed).toBe(true);
  old.emit("reply", { reply: "忽略" });
  host.show(approval);
  const n = last();
  host.handle({ type: "run.finished", conversationId, runId, status: "cancelled", error: null });
  expect(n.closed).toBe(true);
  n.emit("action", { actionIndex: 1 });
  host.show(done);
  host.dispose();
  last().emit("reply", { reply: "过期" });
  expect(port.execute).not.toHaveBeenCalled();
  expect(port.respond).not.toHaveBeenCalled();
});

it("revalidates the underlying request and opens the matching chat on delivery errors", async () => {
  host.show(approval);
  vi.mocked(port.current).mockReturnValueOnce(false);
  last().emit("action", { actionIndex: 1 });
  expect(port.execute).not.toHaveBeenCalled();
  vi.mocked(port.execute).mockRejectedValueOnce(new Error("not running"));
  host.show(done);
  last().emit("reply", { reply: "hello" });
  await vi.waitFor(() => expect(port.open).toHaveBeenCalledWith(conversationId));
  expect(port.error).toHaveBeenCalledOnce();
});

it("leaves a clickable fallback after an XML failure", () => {
  host.show(approval);
  last().emit("failed", {}, "not supported");
  expect(ui.shown).toHaveLength(2);
  expect(last().toastXml).toBe("");
  last().emit("click");
  expect(port.open).toHaveBeenCalledWith(conversationId);
});

it("keeps secrets, file contents and URL parameters out of approval previews", () => {
  const describe = (name: string, data: object) => approvalPreview({ name, arguments: JSON.stringify(data) });
  expect(describe("write_file", { path: "out.md", content: "private" })).toBe("写入文件 · out.md");
  expect(describe("run_command", { command: "pnpm test" })).toContain("pnpm test");
  expect(describe("run_command", { command: "curl --header Authorization:private" })).not.toContain("private");
  expect(describe("local_browser_control", { url: "https://demo.test/?session=private" })).toBe("操作本机浏览器 · demo.test");
  expect(noticeCard(approval).buttons.map(b => b.label)).toEqual(["拒绝", "允许一次", "本对话始终允许"]);
});
