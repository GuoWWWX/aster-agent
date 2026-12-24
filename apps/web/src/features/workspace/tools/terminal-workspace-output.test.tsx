// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TERMINAL_CONFIGURATION, type TerminalSession, type TerminalSessionEvent, type TerminalSessionOutput } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { emitWindowResize } from "../../../components/layout/live-panel-resize.js";
import { MockAgentClient, type AgentClient } from "@agent/client";
import { TerminalWorkspace } from "./terminal-workspace.js";

const state = vi.hoisted(() => ({
  output: "", calls: [] as string[],
  observe: (): void => undefined,
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    buffer = { active: { type: "normal" } };
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      state.calls.push(`create:${String(options.cols)}x${String(options.rows)}`);
    }
    attachCustomKeyEventHandler() {}
    loadAddon() {}
    open() {}
    focus() {}
    dispose() {}
    refresh() {}
    clear() { state.output = ""; }
    reset() { state.output = ""; }
    onData() { return { dispose() {} }; }
    resize(columns: number, rows: number) {
      this.cols = columns;
      this.rows = rows;
      state.calls.push(`resize:${columns}x${rows}`);
    }
    write(data: string, callback?: () => void) {
      state.output += data;
      if (data) state.calls.push("write");
      callback?.();
    }
    writeln(data: string) { state.output += `${data}\r\n`; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class {
  fit() { state.calls.push("fit"); }
} }));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: class {
  onContextLoss() {}
  dispose() {}
} }));

const session: TerminalSession = {
  initialSize: { columns: 120, rows: 32 },
  projectId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  shellLabel: "Windows PowerShell",
  windowsPty: { backend: "conpty", buildNumber: 26100 },
};
let root: Root | null = null;
let emit: (event: TerminalSessionEvent) => void;

beforeEach(() => {
  vi.useFakeTimers();
  useWorkbenchUiStore.getState().setTerminalConfiguration(structuredClone(DEFAULT_TERMINAL_CONFIGURATION));
  state.output = "";
  state.calls = [];
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { state.observe = callback; }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  useWorkbenchUiStore.getState().setTerminalConfiguration(structuredClone(DEFAULT_TERMINAL_CONFIGURATION));
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function render(client: AgentClient, initialSession: TerminalSession | null = session): void {
  vi.spyOn(client, "onTerminalSessionEvent").mockImplementation((listener: (event: TerminalSessionEvent) => void) => {
    emit = listener;
    return vi.fn();
  });
  const element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  act(() => root?.render(<TerminalWorkspace active agentClient={client}
    projectId={session.projectId} session={initialSession} onError={vi.fn()} onSessionOpened={vi.fn()} />));
}

describe("terminal font zoom", () => {
  it("changes shared font size and saves once after Ctrl+wheel, but leaves ordinary wheel and disabled zoom alone", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readTerminalSessionOutput").mockResolvedValue({ data: "", nextCursor: 0, truncated: false });
    const save = vi.spyOn(client, "saveTerminalConfiguration");
    render(client);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    const target = document.querySelector(".aster-terminal-surface > div");
    expect(target).not.toBeNull();
    const wheel = (ctrlKey: boolean, deltaY: number) => {
      const event = new WheelEvent("wheel", { ctrlKey, deltaY, bubbles: true, cancelable: true });
      act(() => { target?.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(wheel(false, -100)).toBe(false);
    expect(wheel(true, -100)).toBe(true);
    expect(wheel(true, -100)).toBe(true);
    expect(useWorkbenchUiStore.getState().terminalConfiguration.fontSize).toBe(DEFAULT_TERMINAL_CONFIGURATION.fontSize + 2);
    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ fontSize: DEFAULT_TERMINAL_CONFIGURATION.fontSize + 2 }));
    act(() => useWorkbenchUiStore.getState().setTerminalConfiguration({ ...DEFAULT_TERMINAL_CONFIGURATION, ctrlWheelZoom: false }));
    expect(wheel(true, 100)).toBe(false);
    expect(useWorkbenchUiStore.getState().terminalConfiguration.fontSize).toBe(DEFAULT_TERMINAL_CONFIGURATION.fontSize);
  });
  it("accumulates small trackpad pinch deltas instead of jumping 1px per event", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readTerminalSessionOutput").mockResolvedValue({ data: "", nextCursor: 0, truncated: false });
    render(client);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    const target = document.querySelector(".aster-terminal-surface > div");
    const wheel = (deltaY: number) => {
      act(() => { target?.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY, bubbles: true, cancelable: true })); });
    };
    wheel(-15);
    wheel(-15);
    expect(useWorkbenchUiStore.getState().terminalConfiguration.fontSize).toBe(DEFAULT_TERMINAL_CONFIGURATION.fontSize);
    wheel(10); // reversal resets accumulator
    wheel(-20);
    expect(useWorkbenchUiStore.getState().terminalConfiguration.fontSize).toBe(DEFAULT_TERMINAL_CONFIGURATION.fontSize);
    wheel(-25);
    expect(useWorkbenchUiStore.getState().terminalConfiguration.fontSize).toBe(DEFAULT_TERMINAL_CONFIGURATION.fontSize + 1);
  });
});

describe("terminal startup replay", () => {
  it("deduplicates overlapping live output and parses history at its initial size before fitting", async () => {
    // Compare raw text; semantic highlighting would interleave color codes.
    useWorkbenchUiStore.getState().setTerminalConfiguration({ ...DEFAULT_TERMINAL_CONFIGURATION, smartHighlight: false });
    const client = new MockAgentClient();
    let resolveHistory: (output: TerminalSessionOutput) => void = () => undefined;
    vi.spyOn(client, "readTerminalSessionOutput").mockImplementation(() => new Promise((resolve) => {
      resolveHistory = resolve;
    }));
    vi.spyOn(client, "resizeTerminalSession").mockResolvedValue(undefined);
    render(client);
    const history = "profile warning\r\nPS> ";
    const command = "ping example.com\r\nReply from 127.0.0.1\r\n";
    emit({ type: "data", sessionId: session.sessionId, data: history + command,
      nextCursor: history.length + command.length });
    await act(async () => {
      resolveHistory({ data: history, nextCursor: history.length, truncated: false });
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(state.output).toBe(history + command);
    expect(state.calls.indexOf("resize:120x32")).toBeLessThan(state.calls.indexOf("write"));
    expect(state.calls.indexOf("write")).toBeLessThan(state.calls.indexOf("fit"));
    // A delayed event may already be included in the read response.
    emit({ type: "data", sessionId: session.sessionId, data: command,
      nextCursor: history.length + command.length });
    await vi.advanceTimersByTimeAsync(20);
    expect(state.output).toBe(history + command);
  });

  it("reads all bounded history pages, including startup output before a newly opened session resolves", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "openTerminalSession").mockResolvedValue(session);
    const read = vi.spyOn(client, "readTerminalSessionOutput")
      .mockResolvedValueOnce({ data: "startup\r\n", nextCursor: 9, truncated: true })
      .mockResolvedValueOnce({ data: "PS> ", nextCursor: 13, truncated: false });
    vi.spyOn(client, "resizeTerminalSession").mockResolvedValue(undefined);
    render(client, null);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenNthCalledWith(2, {
      afterCursor: 9, maxChars: 65_536, sessionId: session.sessionId,
    });
    expect(state.output).toBe("startup\r\nPS> ");
  });

  it("coalesces layout animation resize notifications and disposes the pending resize", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readTerminalSessionOutput").mockResolvedValue({ data: "PS> ", nextCursor: 4, truncated: false });
    const resize = vi.spyOn(client, "resizeTerminalSession").mockResolvedValue(undefined);
    render(client);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    for (let step = 0; step < 10; step += 1) {
      state.observe();
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(resize).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120);
    expect(resize).toHaveBeenCalledOnce();
    state.observe();
    act(() => root?.unmount());
    root = null;
    await vi.advanceTimersByTimeAsync(200);
    expect(resize).toHaveBeenCalledOnce();
  });

  it("defers fit and PTY resize IPC while window resize is active until settled", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readTerminalSessionOutput").mockResolvedValue({ data: "PS> ", nextCursor: 4, truncated: false });
    const resize = vi.spyOn(client, "resizeTerminalSession").mockResolvedValue(undefined);
    render(client);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(resize).not.toHaveBeenCalled();

    const fitBefore = state.calls.filter((entry) => entry === "fit").length;
    try {
      document.body.dataset.resizingWindow = "true";
      state.observe();
      await vi.advanceTimersByTimeAsync(240);
      expect(state.calls.filter((entry) => entry === "fit")).toHaveLength(fitBefore);
      expect(resize).not.toHaveBeenCalled();

      delete document.body.dataset.resizingWindow;
      emitWindowResize({ phase: "end" });
      expect(state.calls.filter((entry) => entry === "fit")).toHaveLength(fitBefore + 1);
      expect(resize).toHaveBeenCalledOnce();
    } finally {
      delete document.body.dataset.resizingWindow;
    }
  });
});
