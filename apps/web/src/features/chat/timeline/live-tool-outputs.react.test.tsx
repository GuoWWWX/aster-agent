// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createStore } from "zustand/vanilla";
import { expect, it, vi } from "vitest";
import { LiveToolOutputContext, useCommandOutput, useCommandStatus, type LiveToolOutputs } from "./live-tool-outputs.js";

it("isolates output to the expanded terminal and keeps collapsed siblings up to date", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const ids = Array.from({ length: 20 }, (_, i) => String(i));
  const initial = { status: "running" as const, stdout: "", stderr: "", exitCode: null, timedOut: false, truncated: false };
  const store = createStore<LiveToolOutputs>(() => Object.fromEntries(ids.map(id => [id, initial])));
  const headers = vi.fn();
  const terminals = vi.fn();
  function Header({ id }: { id: string }) {
    const status = useCommandStatus(id);
    headers(id, status?.status);
    return null;
  }
  function Terminal({ id }: { id: string }) {
    const output = useCommandOutput(id);
    terminals(id);
    return <pre>{output?.stdout}</pre>;
  }
  const show = (id: string) => act(() => root.render(
    <LiveToolOutputContext.Provider value={store}>
      {ids.map(key => <Header key={key} id={key} />)}
      <Terminal id={id} />
    </LiveToolOutputContext.Provider>,
  ));
  try {
    show("0");
    headers.mockClear();
    terminals.mockClear();
    for (let i = 0; i < 120; i++) {
      act(() => {
        for (const id of ids.slice(1)) store.setState({ [id]: { ...initial, stdout: id + "-" + i } });
      });
    }
    expect(headers).not.toHaveBeenCalled();
    expect(terminals).not.toHaveBeenCalled();
    act(() => store.setState({ "0": { ...initial, stdout: "visible" } }));
    expect(host.textContent).toBe("visible");
    expect(headers).not.toHaveBeenCalled();
    act(() => store.setState({ "8": { ...initial, status: "failed", timedOut: true } }));
    expect(headers.mock.calls).toEqual([["8", "failed"]]);
    show("19");
    expect(host.textContent).toBe("19-119");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
