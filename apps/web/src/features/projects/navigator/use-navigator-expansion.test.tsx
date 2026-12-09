// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createProjectSession } from "../sessions/project-session-model.js";
import { useNavigatorExpansion } from "./use-navigator-expansion.js";

let root: Root | null = null;
let frameId = 0;
const frames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  frames.clear(); frameId = 0;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    frames.set(++frameId, callback); return frameId;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id); });
});

afterEach(() => {
  act(() => root?.unmount()); root = null;
  document.body.replaceChildren();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function runNextFrame(): void {
  const next = frames.entries().next().value;
  if (next === undefined) throw new Error("No pending animation frame");
  frames.delete(next[0]);
  act(() => next[1](0));
}

async function fixture() {
  const target = { ...createProjectSession("project-a", [], "target"), parentConversationId: "parent" };
  const sessions = [target];
  const locateRequest = { id: target.id, kind: "session" as const, requestId: 1 };
  let expansion!: ReturnType<typeof useNavigatorExpansion>;
  const scroll = vi.fn();
  function Harness() {
    expansion = useNavigatorExpansion({ activeProjectId: null,
      locateRequest, sessions });
    return <div ref={expansion.bodyRef}><button data-navigator-key="session:target"
      ref={element => { if (element !== null) element.scrollIntoView = scroll; }} /></div>;
  }
  const container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  await act(async () => { root?.render(<Harness />); await Promise.resolve(); });
  return { current: () => expansion, scroll };
}

it("reveals the located conversation's project and parent before scrolling the row", async () => {
  const f = await fixture();
  expect(f.current().isProjectExpanded("project-a")).toBe(true);
  expect(f.current().expandedSessionIds.has("parent")).toBe(true);
  expect(f.scroll).not.toHaveBeenCalled();
  runNextFrame();
  expect(f.scroll).not.toHaveBeenCalled();
  runNextFrame();
  expect(f.scroll).toHaveBeenCalledExactlyOnceWith({ behavior: "smooth", block: "center" });
});

it("cancels the pending locate animation frame when the navigator unmounts", async () => {
  const f = await fixture();
  runNextFrame();
  expect(frames.size).toBe(1);
  act(() => { root?.unmount(); root = null; });
  expect(frames.size).toBe(0);
  expect(f.scroll).not.toHaveBeenCalled();
});

it("atomically applies rapid project expansion toggles and debounces storage persistence", async () => {
  vi.useFakeTimers();
  const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
  try {
    let expansion!: ReturnType<typeof useNavigatorExpansion>;
    function Harness() {
      expansion = useNavigatorExpansion({
        activeProjectId: "project-a",
        locateRequest: null,
        sessions: [],
      });
      return <div ref={expansion.bodyRef} />;
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<Harness />);
      await Promise.resolve();
    });

    expect(expansion.isProjectExpanded("project-a")).toBe(true);
    expect(setItemSpy).not.toHaveBeenCalled();

    // Two toggles queued in the same batch must collapse then re-expand without losing the second click.
    act(() => {
      expansion.toggleProjectExpansion("project-a");
      expansion.toggleProjectExpansion("project-a");
    });
    expect(expansion.isProjectExpanded("project-a")).toBe(true);
    expect(setItemSpy).not.toHaveBeenCalled();

    // Triple toggle collapses cleanly and flushes after the debounce window.
    act(() => {
      expansion.toggleProjectExpansion("project-a");
      expansion.toggleProjectExpansion("project-a");
      expansion.toggleProjectExpansion("project-a");
    });
    expect(expansion.isProjectExpanded("project-a")).toBe(false);
    expect(setItemSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(
      window.localStorage.getItem("agent-workbench.project-navigator-expansion.v1") ?? "{}",
    ) as { collapsedProjectIds?: string[]; expandedProjectIds?: string[] };
    expect(saved.collapsedProjectIds).toContain("project-a");
    expect(saved.expandedProjectIds).not.toContain("project-a");

    // Pending edits also flush synchronously on unmount.
    act(() => {
      expansion.toggleProjectExpansion("project-a");
    });
    expect(expansion.isProjectExpanded("project-a")).toBe(true);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    act(() => {
      root?.unmount();
      root = null;
    });
    expect(setItemSpy).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("does not re-scroll the sidebar when sessions update under the same locateRequest", async () => {
  const target = { ...createProjectSession("project-a", [], "target"), parentConversationId: "parent" };
  const locateRequest = { id: target.id, kind: "session" as const, requestId: 7 };
  const scroll = vi.fn();

  function Harness({ sessions }: { sessions: ReturnType<typeof createProjectSession>[] }) {
    const expansion = useNavigatorExpansion({ activeProjectId: null, locateRequest, sessions });
    return <div ref={expansion.bodyRef}><button data-navigator-key="session:target"
      ref={element => { if (element !== null) element.scrollIntoView = scroll; }} /></div>;
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness sessions={[target]} />);
    await Promise.resolve();
  });
  runNextFrame();
  runNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);

  await act(async () => {
    root?.render(<Harness sessions={[{ ...target, title: "Updated during run" }]} />);
    await Promise.resolve();
  });
  expect(frames.size).toBe(0);
  expect(scroll).toHaveBeenCalledTimes(1);
});
