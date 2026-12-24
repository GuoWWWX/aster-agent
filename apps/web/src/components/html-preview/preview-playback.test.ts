// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { trackPreviewPlayback } from "./preview-playback.js";

const observers = new Map<Element, (height: number) => void>();
const cleanup: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element): void {
      observers.set(target, height => this.callback([{
        isIntersecting: height > 0, intersectionRatio: height / 300, intersectionRect: { height },
      } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    disconnect(): void {}
  });
});
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop();
  vi.unstubAllGlobals();
  observers.clear();
  document.body.replaceChildren();
});

function player(id: string, root = document.createElement("div")) {
  root.setAttribute("data-deferred-scroll-root", "");
  if (!root.isConnected) document.body.append(root);
  const frame = document.createElement("iframe");
  const section = document.createElement("section");
  root.append(section);
  section.append(frame);
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  const preview = { id, source: "same", title: id, url: "http://127.0.0.1:8080/" + id };
  cleanup.push(trackPreviewPlayback(frame, preview));
  const show = observers.get(frame)!;
  show(300);
  return { frame, root, post, show,
    active: () => (post.mock.lastCall?.[0] as { active: boolean }).active };
}

it("parks even the retained pixel and resumes the same frame only when its conversation returns", async () => {
  const card = player("one");
  expect(card.active()).toBe(true);
  card.show(1);
  card.show(0);
  expect(card.active()).toBe(false);
  expect(card.post).toHaveBeenCalledTimes(2);
  card.root.setAttribute("data-viewport-inactive", "");
  card.show(300);
  expect(card.active()).toBe(false);
  card.root.removeAttribute("data-viewport-inactive");
  await Promise.resolve();
  expect(card.active()).toBe(true);
  expect(card.frame.isConnected).toBe(true);
});

it("plays both visible previews even after clicking the older one or returning to the newer one", () => {
  const older = player("one");
  const latest = player("two", older.root);
  const playing = () => [older.active(), latest.active()];
  expect(playing()).toEqual([true, true]);
  older.frame.click();
  expect(playing()).toEqual([true, true]);
  latest.show(1);
  expect(playing()).toEqual([true, false]);
  older.show(0);
  latest.show(100);
  expect(playing()).toEqual([false, true]);
  older.show(100);
  expect(playing()).toEqual([true, true]);
  expect(latest.post).toHaveBeenCalledTimes(3);
});

it("pauses a hidden conversation without interrupting a visible side preview", async () => {
  const chat = player("chat");
  const panel = player("panel");
  expect([chat.active(), panel.active()]).toEqual([true, true]);
  chat.root.setAttribute("data-viewport-inactive", "");
  await Promise.resolve();
  expect([chat.active(), panel.active()]).toEqual([false, true]);
  chat.root.removeAttribute("data-viewport-inactive");
  await Promise.resolve();
  expect([chat.active(), panel.active()]).toEqual([true, true]);
});

it("pauses on document hide and resumes only frames still in view", () => {
  const visible = player("visible");
  const hidden = player("hidden", visible.root);
  const visibility = vi.spyOn(document, "hidden", "get");
  try {
    visibility.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect([visible.active(), hidden.active()]).toEqual([false, false]);
    hidden.show(0);
    visibility.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect([visible.active(), hidden.active()]).toEqual([true, false]);
  } finally {
    visibility.mockRestore();
  }
});
