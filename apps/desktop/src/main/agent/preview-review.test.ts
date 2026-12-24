import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { ToolExecutionResult } from "../tools/project-tool-registry.js";
import { PreviewReview } from "./preview-review.js";

const call = { id: "frame", name: "present_html", arguments: '{"sourceRef":"latest","action":"capture"}' };
const fence = "~~~jsx\n<div />\n~~~";
function capture(id: string, pixels = true): ToolExecutionResult {
  return { kind: "completed", isError: false,
    content: JSON.stringify({ ok: true, value: { sourceRef: "codeblock:" + id + ":1" } }),
    modelAttachments: pixels ? [{ contextTokens: 1, data: "cGl4ZWxz", id: "frame", kind: "image", mimeType: "image/jpeg",
      name: "phase.jpg", projectPath: null, readState: "preview", source: "browser", truncated: false }] : [],
  };
}

it("does not promote an ordinary code example or an unfinished fence to a visual task", () => {
  const review = new PreviewReview();
  review.observeReply(randomUUID(), fence);
  expect(review.nextNotice()).toBeNull();
  const empty = new PreviewReview();
  empty.observeTool(call, { kind: "completed", isError: true, content: "{}" });
  empty.observeReply(randomUUID(), "~~~jsx\n<div>");
  expect(empty.nextNotice()).toBeNull();
});

it("requires matching pixels, not an old source or a receipt alone, and limits retries", () => {
  const review = new PreviewReview();
  const first = randomUUID();
  review.observeReply(first, fence);
  review.observeTool(call, capture(first, false));
  expect(review.nextNotice()).toContain(first);
  expect(review.nextNotice()).toBeNull();
  const next = randomUUID();
  review.observeReply(next, fence);
  review.observeTool(call, capture(first));
  expect(review.nextNotice()).toContain(next);
  review.observeReply(randomUUID(), fence);
  expect(review.nextNotice()).not.toBeNull();
  review.observeReply(randomUUID(), fence);
  expect(review.nextNotice()).toBeNull();
});

it("accepts a matching screenshot without adding another turn", () => {
  const review = new PreviewReview();
  const id = randomUUID();
  review.observeReply(id, fence);
  review.observeTool(call, capture(id));
  expect(review.nextNotice()).toBeNull();
});

const fileCall = { ...call, arguments: JSON.stringify({ action: "capture", path: "art/Ride.jsx" }) };
const change = { operation: "replace_in_file" as const, path: "art/Ride.jsx" };
const applied = { kind: "completed" as const, isError: false, content: "{}" };

it("asks for the revised file only when earlier screenshots have become stale", () => {
  const review = new PreviewReview();
  review.observeTool(fileCall, capture("first"));
  review.observeTool({ ...call, name: change.operation }, applied, change);
  review.observeTool(fileCall, capture("receipt", false));
  review.observeTool({ ...fileCall, arguments: '{"action":"capture","path":"other.jsx"}' }, capture("other"));
  const notice = review.nextNotice();
  expect(notice).toContain('path="art/Ride.jsx"');
  expect(notice).not.toContain("sourceRef");
  expect(review.nextNotice()).toBeNull();
  review.observeTool({ ...call, name: change.operation }, applied, change);
  review.observeTool(fileCall, capture("latest"));
  expect(review.nextNotice()).toBeNull();
});

it("does not request screenshots for unrelated edits, rejected writes or deleted files", () => {
  const review = new PreviewReview();
  const edit = { ...call, name: change.operation };
  review.observeTool(edit, applied, change);
  expect(review.nextNotice()).toBeNull();
  review.observeTool(fileCall, capture("first"));
  review.observeTool(edit, { ...applied, isError: true }, change);
  review.observeTool(edit, applied, { ...change, path: "other.jsx" });
  expect(review.nextNotice()).toBeNull();
  review.observeTool(edit, applied, change);
  review.observeTool(edit, applied, { ...change, operation: "delete_file" });
  expect(review.nextNotice()).toBeNull();
});

const selectorFence = '~~~html\n<div role="radiogroup"><button role="radio">日</button><button role="radio">月</button></div>\n~~~';

it("reminds once for an explicit selector preview missing an interaction, even without a skill call", () => {
  const review = new PreviewReview("做两种三选一切换控件，HTML 代码块预览");
  const id = randomUUID();
  review.observeReply(id, selectorFence);
  review.observeTool(call, capture(id));
  expect(review.nextNotice()).toContain("ArrowRight");
  expect(review.nextNotice()).toBeNull();
});

it("accepts the matching interaction and leaves ordinary examples and opt-outs alone", () => {
  for (const input of ["解释这段代码", "HTML 预览，不要截图", "只输出代码，不用工具，手工预览", "静态预览"]) {
    const review = new PreviewReview(input);
    review.observeReply(randomUUID(), selectorFence);
    expect(review.nextNotice()).toBeNull();
  }
  const id = randomUUID();
  const review = new PreviewReview("给我预览");
  review.observeReply(id, selectorFence);
  review.observeTool({ ...call, arguments: JSON.stringify({ action: "capture", sourceRef: "latest",
    actions: [{ action: "key", key: "ArrowRight" }], frames: 3, intervalMs: 100 }) }, capture(id));
  expect(review.nextNotice()).toBeNull();
});
