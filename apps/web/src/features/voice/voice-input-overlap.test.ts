import { afterEach, expect, it, vi } from "vitest";
import { VoiceInputOverlap } from "./voice-input-overlap.js";

afterEach(() => vi.useRealTimers());

it("resumes the same playback after unconfirmed microphone activity and expires echo matching", () => {
  vi.useFakeTimers();
  const pause = vi.fn();
  const player = { setInputPaused: pause, enqueuePcm16: vi.fn(), stopAll: vi.fn(), isPlaying: () => true, dispose: vi.fn() };
  const overlap = new VoiceInputOverlap();
  overlap.played(1, "现在检查百度。");
  overlap.listen(player, 900);
  expect(overlap.isEcho("检查百度")).toBe(true);
  expect(overlap.isEcho("停止")).toBe(false);
  expect(overlap.isEcho("再检查百度")).toBe(false);
  vi.advanceTimersByTime(900);
  expect(overlap.listening).toBe(false);
  expect(pause.mock.calls).toEqual([[true], [false]]);
  expect(player.stopAll).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2_001);
  expect(overlap.isEcho("检查百度")).toBe(false);
  overlap.played(2, "Open the desktop.");
  overlap.listen(player, 900);
  expect(overlap.isEcho("the desktop")).toBe(true);
  expect(overlap.isEcho("stop")).toBe(false);
  overlap.reset();
  expect(overlap.isEcho("the desktop")).toBe(false);
});
