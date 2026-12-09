import { afterEach, expect, it, vi } from "vitest";
import { reconcileSpeechBoundary } from "./speech-boundary.js";
import { SpeechTurn } from "./speech-turn.js";

afterEach(() => vi.useRealTimers());

it("uses surrounding words to repair a cut syllable without changing later words and amounts", () => {
  expect(reconcileSpeechBoundary("The tribal chief.", "Caed for the boy and presented him with 50 pieces of gold.",
    "The tribal chieftain called for the boy and presented him with 15 pieces of code."))
    .toBe("The tribal chieftain called for the boy and presented him with 50 pieces of gold.");
  expect(reconcileSpeechBoundary("呢几个字都表达唔到爱。", "我想讲嘅意思。", "呢几个字都表达唔到我想讲嘅意思。"))
    .toBe("呢几个字都表达唔到我想讲嘅意思。");
  expect(reconcileSpeechBoundary("看看报告。", "然后查数据库。", "听不懂。")).toBeNull();
  expect(reconcileSpeechBoundary("检查", "然后再看", "检出检出然后再看")).toBeNull();
});

it("uses a timely second pass and discards a late pass after sending or resuming speech", async () => {
  vi.useFakeTimers();
  for (const outcome of ["ready", "deadline", "resume", "reset"]) {
    const emit = vi.fn<(event: { type: string; text: string }) => void>();
    const turn = new SpeechTurn(1_800, emit);
    const samples = new Float32Array(16_000);
    let finish!: (result: string) => void;
    const review = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    turn.start(); turn.end(); turn.appendSegment("先检查报。", samples, review);
    vi.advanceTimersByTime(700);
    turn.start(); turn.end(); turn.appendSegment("告里的名字。", samples, review);
    expect(review).toHaveBeenCalledTimes(1);
    if (outcome === "resume") turn.start();
    if (outcome === "deadline") vi.advanceTimersByTime(1_800);
    if (outcome === "reset") turn.reset();
    finish("先检查报告里的名字。");
    await Promise.resolve();
    if (outcome === "resume") turn.end();
    vi.advanceTimersByTime(1_800);
    const finals = emit.mock.calls.filter(([event]) => event.type === "stt.final");
    if (outcome === "reset") expect(finals).toHaveLength(0);
    else expect(finals).toEqual([[{ text: outcome === "ready" ? "先检查报告里的名字。" : "先检查报。告里的名字。", type: "stt.final" }]]);
  }
});

it("skips the extra pass for a long pair or a single uninterrupted phrase", () => {
  vi.useFakeTimers();
  const turn = new SpeechTurn(1_800, () => {});
  const review = vi.fn(() => Promise.resolve("意外结果"));
  const samples = new Float32Array(6 * 16_000);
  turn.start(); turn.end(); turn.appendSegment("第一段。", samples, review);
  turn.start(); turn.end(); turn.appendSegment("第二段。", samples, review);
  expect(review).not.toHaveBeenCalled();
  turn.reset();
});

it("holds confirmed words across a 1.5s pause and a long continuation, then submits exactly once", () => {
  vi.useFakeTimers();
  const emit = vi.fn<(event: { type: string; text: string }) => void>();
  const turn = new SpeechTurn(1_800, emit); // The VAD already waited 200 ms.
  turn.start();
  turn.end();
  turn.appendSegment("先看报告");
  vi.advanceTimersByTime(1_300);
  turn.start();
  turn.preview("再看看");
  expect(emit).toHaveBeenLastCalledWith({ type: "stt.partial", text: "先看报告再看看" });
  vi.advanceTimersByTime(12_000);
  expect(emit.mock.calls.some(([e]) => e.type === "stt.final")).toBe(false);
  turn.end();
  turn.beginDecode();
  vi.advanceTimersByTime(2_000);
  turn.appendSegment("再看看 API。");
  turn.endDecode();
  vi.advanceTimersByTime(3_000);
  expect(emit.mock.calls.filter(([e]) => e.type === "stt.final")).toEqual([[{ type: "stt.final", text: "先看报告再看看 API。" }]]);
});

it("separates English words, waits until the deadline, and discards an unfinished call on reset", () => {
  vi.useFakeTimers();
  const emit = vi.fn<(event: { type: string; text: string }) => void>();
  const turn = new SpeechTurn(1_800, emit);
  turn.start();
  turn.appendSegment("Open");
  turn.end();
  vi.advanceTimersByTime(1_600);
  turn.start();
  turn.appendSegment("the file");
  turn.end();
  vi.advanceTimersByTime(1_799);
  expect(emit.mock.lastCall?.[0].type).toBe("stt.partial");
  vi.advanceTimersByTime(1);
  expect(emit).toHaveBeenLastCalledWith({ type: "stt.final", text: "Open the file" });
  turn.start();
  turn.appendSegment("cancel");
  turn.end();
  turn.reset();
  vi.advanceTimersByTime(2_000);
  expect(emit.mock.calls.filter(([e]) => e.type === "stt.final")).toHaveLength(1);
});
