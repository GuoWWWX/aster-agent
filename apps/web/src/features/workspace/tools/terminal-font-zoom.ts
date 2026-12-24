import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";

type PendingSave = { timer: ReturnType<typeof setTimeout> | null; chain: Promise<void> };
const saves = new WeakMap<AgentClient, PendingSave>();

/** One debounced writer per desktop client, shared by all visible terminals. */
export function queueTerminalFontSizeSave(client: AgentClient, onError: (error: string) => void): void {
  let pending = saves.get(client);
  if (pending === undefined) {
    pending = { timer: null, chain: Promise.resolve() };
    saves.set(client, pending);
  }
  const state = pending;
  if (state.timer !== null) clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    // Read the latest shared config when the queued save actually executes.
    state.chain = state.chain.then(async () => {
      try { await client.saveTerminalConfiguration(useWorkbenchUiStore.getState().terminalConfiguration); }
      catch (error) { onError(error instanceof Error ? error.message : "无法保存终端字号。"); }
    });
  }, 300);
}
