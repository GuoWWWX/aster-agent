import type { DesktopBridge } from "@agent/protocol";
import { ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC_CHANNELS } from "@agent/protocol/preload";
import { toAgentClientError } from "../agent-error.js";

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export type BridgeResult<Key extends keyof DesktopBridge> = Awaited<
  ReturnType<DesktopBridge[Key]>
>;

export async function invoke<Result>(channel: IpcChannel, input?: unknown): Promise<Result> {
  try {
    return input === undefined
      ? await (ipcRenderer.invoke(channel) as Promise<Result>)
      : await (ipcRenderer.invoke(channel, input) as Promise<Result>);
  } catch (reason) {
    throw toAgentClientError(reason);
  }
}

export function subscribeIpcEvent<Value>(
  channel: IpcChannel,
  parse: (raw: unknown) => Value,
  listener: (value: Value) => void,
): () => void {
  const handle = (_event: IpcRendererEvent, value: unknown): void => {
    listener(parse(value));
  };
  ipcRenderer.on(channel, handle);
  return () => ipcRenderer.removeListener(channel, handle);
}
