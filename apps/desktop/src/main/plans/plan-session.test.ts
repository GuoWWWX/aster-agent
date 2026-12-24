import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { conversationTaskListSchema, parsePlanLink, planLink, planPath } from "@agent/protocol";
import { PlanSession, planIntent } from "./plan-session.js";
import { PlanStore } from "./plan-store.js";

const roots: string[] = [];
function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), "aster-plan-test-"));
  roots.push(root);
  const id = randomUUID();
  mkdirSync(path.join(root, id));
  const store = new PlanStore({ getPath: owner => path.join(root, owner, "conversation.jsonl") });
  return { id, store };
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("conversation plans", () => {
  it.each([
    ["/plan 设计应用", "create"], ["给我制定一份开发计划", "create"], ["先出一个方案给我看看", "create"],
    ["帮我规划一下这个项目", "create"], ["修改计划第二部分", "revise"], ["计划里的第三部分再完善一下", "revise"],
    ["按照这个计划执行", "execute"], ["这个计划有什么问题", "discuss"], ["行，就按这个来", "resume"],
    ["先规划一下，然后直接开始做", null], ["解释一下 /plan 的用法", null], ["帮我修复计划任务的 bug", null],
    ["请修改计划任务的定时器", null], ["执行计划任务的测试", null], ["不执行计划，先检查计划有哪些风险", "discuss"],
    ["按计划执行会有什么风险？", "discuss"], ["先规划再执行", null], ["先别执行计划", "discuss"],
  ])("scopes %s", (text, expected) => expect(planIntent(text)).toBe(expected));

  it("isolates revisions, rejects stale edits and includes plan text only once", () => {
    const { id, store } = setup();
    const draft = PlanSession.start(store, id, "/plan 做点事")!;
    expect(() => draft.check("run_command")).toThrow();
    expect(() => draft.check("write_file")).toThrow();
    draft.check("read_file");
    const link = draft.finish("# 测试\n## 一\n目标\n验收");
    const ref = parsePlanLink(link)!;
    const doc = store.get(id, ref.planId);
    expect(store.current(id)).toBe(ref.planId);
    expect(() => store.get(randomUUID(), ref.planId)).toThrow();
    expect(PlanSession.start(store, id, "行，就按这个来", "上个话题")).toBeNull();
    expect(PlanSession.start(store, id, "行，就按这个来", link)?.executing).toBe(true);
    const edit = PlanSession.start(store, id, "修改计划")!;
    expect(edit.context()[0]?.content).toContain("4| 验收");
    expect(edit.context()).toEqual([]);
    const changed = edit.finish("# 测试\n修订");
    expect(parsePlanLink(changed)?.revision).toBe(2);
    expect(() => edit.finish("# 冲突\n不覆盖")).toThrow();
    expect(() => PlanSession.start(store, id, "执行计划 " + planLink(doc))).toThrow();
    expect(store.get(id, ref.planId, 1).markdown).toEqual(doc.markdown);
    expect(() => store.get(id, "../escape")).toThrow();
  });

  it("pins lines, moves unchanged ranges and invalidates changed completion", () => {
    const { id, store } = setup();
    const doc = store.save(id, "# 方案\n范围\n验收");
    const file = planPath(doc.planId, 1);
    const step = { id: randomUUID(), title: "核对", status: "running", description: `[要求](${file}#L2-L3)` };
    const run = PlanSession.start(store, id, "执行计划 " + planLink(doc))!;
    expect(() => run.check("write_file")).toThrow();
    run.observe(conversationTaskListSchema.parse({ conversationId: id, tasks: [step], updatedAt: new Date().toISOString() }));
    run.check("write_file");
    run.observe(null);
    const save = (n: number, text: string) => store.save(id, text, { planId: doc.planId, expectedRevision: n });
    const next = save(1, "# 方案\n前言\n范围\n验收");
    expect(next.completed).toBe(1);
    expect(store.head(id, doc.planId).steps[0]?.description).toContain("v2.md#L3-L4");
    expect(save(2, "# 方案\n前言\n新范围\n验收").completed).toBe(0);
    expect(store.readLines(id, JSON.stringify({ path: file, startLine: 2, endLine: 2 })).content).toContain("范围");
  });
});
