// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { VoicePlaybackCaptions, useSpokenReplies } from "./voice-playback-captions.js";
import { StreamingSentenceSegmenter } from "./streaming-sentence-segmenter.js";
import { VoiceReplyContent } from "./voice-reply-content.js";

it("renders the original Chinese punctuation throughout playback of a spelled-out address", () => {
  const content = "198.51.100.27——念作：“一九八，点，五一，点，一零零，点，二七。”";
  const id = "quoted-address";
  const captions = new VoicePlaybackCaptions();
  const segmenter = new StreamingSentenceSegmenter();
  const clauses = [...Array.from(content).flatMap(ch => segmenter.push(ch)), ...segmenter.flush()];
  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  captions.watch(id);
  try {
    act(() => root.render(<VoiceReplyContent messageId={id} streaming={false} content={content} />));
    let prefix = "";
    clauses.forEach((clause, sequence) => {
      captions.begin(sequence, id);
      const play = captions.chunk(sequence, clause, 1, 1, () => undefined);
      captions.done(sequence);
      act(() => play(1));
      prefix += clause;
      expect(rootElement.textContent).toBe(prefix);
    });
    expect(rootElement.textContent).toBe(content);
    act(() => captions.seal(id));
    expect(rootElement.querySelector("p")?.textContent).toBe(content);
  } finally {
    act(() => root.unmount());
    captions.clear();
  }
});

it("paces Chinese characters and whole English words without rendering an expand button and releases rich text at the end", () => {
  const captions = new VoicePlaybackCaptions();
  const output = vi.fn();
  const id = "message";
  const div = document.createElement("div");
  const root = createRoot(div);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  captions.watch(id);
  captions.begin(1, id);
  captions.begin(2, id);
  const first = captions.chunk(1, "打开 API。", 0.5, 1, output);
  const second = captions.chunk(1, "打开 API。", 1, 1, output);
  const next = captions.chunk(2, "谢谢。", 1, 1, output);
  captions.done(1);
  captions.done(2);
  captions.seal(id);
  try {
    act(() => root.render(<VoiceReplyContent messageId={id} streaming={false} content="打开 **API**。谢谢。" />));
    expect(div.textContent).toBe("");
    expect(div.querySelector("button")).toBeNull();
    act(() => first(0.1));
    expect(div.textContent).toBe("打");
    expect(div.querySelector("button")).toBeNull();
    act(() => { first(1); second(0.8); });
    expect(div.textContent).toContain("打开 API。");
    expect(div.textContent).not.toContain("谢谢");
    expect(div.querySelector("button")).toBeNull();
    act(() => { second(1); next(1); });
    expect(useSpokenReplies.getState().has(id)).toBe(false);
    expect(div.querySelector("strong")?.textContent).toBe("API");
    expect(div.textContent).toContain("谢谢。");
    expect(div.querySelector("button")).toBeNull();
    const stale = captions.chunk(3, "旧回复", 1, 1, output);
    captions.clear();
    output.mockClear();
    stale(1);
    expect(output).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    captions.clear();
  }
});

it("immediately dumps all remaining backend text into the bubble when playback is interrupted", () => {
  const captions = new VoicePlaybackCaptions();
  const id = "interrupted-message";
  const fullContent = "第一句已经播完。第二句后台早就输出完了但还没念到。";
  const div = document.createElement("div");
  const root = createRoot(div);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  captions.watch(id);
  captions.begin(1, id);
  const update = captions.chunk(1, "第一句已经播完。", 1, 1, () => undefined);
  captions.done(1);
  captions.seal(id);
  try {
    act(() => root.render(<VoiceReplyContent messageId={id} streaming={false} content={fullContent} />));
    act(() => update(0.25));
    expect(div.textContent).toBe("第一");
    expect(div.querySelector("button")).toBeNull();

    act(() => captions.clear());
    expect(useSpokenReplies.getState().has(id)).toBe(false);
    expect(div.textContent).toContain(fullContent);
  } finally {
    act(() => root.unmount());
    captions.clear();
  }
});
