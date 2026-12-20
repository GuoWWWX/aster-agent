import { expect, it } from "vitest";
import { RuntimeProgress } from "./runtime-progress.js";

const call = (name: string) => [{ id: name, name, arguments: "{}" }];

it("leaves a single command alone and never repeats an already spoken plan", () => {
  const updates = new RuntimeProgress();
  expect(updates.afterBatch(call("run_command"), "", false, true)).toBeNull();
  expect(updates.afterBatch(call("update_task_list"), "我会先定位再验证。", false, true)).toBeNull();
  expect(updates.afterBatch(call("read_file"), "", false, true)).toBeNull();
  expect(updates.afterBatch(call("update_task_list"), "", true, true)).toContain("next step");
  expect(updates.afterBatch(call("update_task_list"), "已经定位，接着改。", true, true)).toBeNull();
});

it("requests a checklist at setup even after a spoken plan, without repeating the plan", () => {
  const updates = new RuntimeProgress();
  const notice = updates.afterBatch(call("load_skill"), "我会先制作再检查。", false, true);
  expect(notice).toContain("update_task_list");
  expect(notice).not.toContain("state the plan");
  expect(updates.afterBatch(call("activate_toolkit"), "", false, true)).toBeNull();
});

it("requests model-authored planning for silent setup, progress at sustained work and failure recovery", () => {
  const updates = new RuntimeProgress();
  expect(updates.afterBatch(call("load_skill"), "", false, true)).toContain("plan");
  for (let i = 0; i < 3; i++) expect(updates.afterBatch(call("read_file"), "", false, true)).toBeNull();
  expect(updates.afterBatch(call("read_file"), "", false, true)).toContain("next step");
  expect(updates.afterBatch(call("write_file"), "", false, false)).toBeNull();
  expect(updates.afterBatch(call("run_command"), "", false, false)).toContain("obstacle");
});
