import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

const PREVIEW_STATE_CHANNEL = "virtual_display.preview.state";
const PREVIEW_CURSOR_CHANNEL = "virtual_display.preview.cursor";
const PREVIEW_FRAME_CHANNEL = "virtual_display.preview.frame";
const PREVIEW_ACTION_CHANNEL = "virtual_display.preview.action";
const PREVIEW_STREAM_STATUS_CHANNEL = "virtual_display.preview.stream_status";

function subscribe(channel: string, listener: (payload: unknown) => void): () => void {
  const handle = (_event: IpcRendererEvent, value: unknown): void => {
    listener(value);
  };
  ipcRenderer.on(channel, handle);
  return () => ipcRenderer.removeListener(channel, handle);
}

contextBridge.exposeInMainWorld("virtualDisplayPreviewBridge", {
  onState(listener: (state: unknown) => void): () => void {
    return subscribe(PREVIEW_STATE_CHANNEL, listener);
  },
  onCursor(listener: (cursor: unknown) => void): () => void {
    return subscribe(PREVIEW_CURSOR_CHANNEL, listener);
  },
  onFallbackFrame(listener: (frame: unknown) => void): () => void {
    return subscribe(PREVIEW_FRAME_CHANNEL, listener);
  },
  sendAction(action: string): void {
    ipcRenderer.send(PREVIEW_ACTION_CHANNEL, action);
  },
  reportStreamStatus(ok: boolean): void {
    ipcRenderer.send(PREVIEW_STREAM_STATUS_CHANNEL, ok);
  },
});
