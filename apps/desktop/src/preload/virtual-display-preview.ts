import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

const PREVIEW_STATE_CHANNEL = "virtual_display.preview.state";
const PREVIEW_CURSOR_CHANNEL = "virtual_display.preview.cursor";
const PREVIEW_FRAME_CHANNEL = "virtual_display.preview.frame";
const PREVIEW_ACTION_CHANNEL = "virtual_display.preview.action";
const PREVIEW_STREAM_STATUS_CHANNEL = "virtual_display.preview.stream_status";
const READ_FRAME = "virtual_display.preview.read_frame";
const FRAME_READY = "virtual_display.preview.frame_ready";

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
  onReadFrame(listener: (request: unknown) => void): () => void {
    return subscribe(READ_FRAME, listener);
  },
  frameReady(id: number, image: Uint8Array | number | null): void {
    ipcRenderer.send(FRAME_READY, id, image);
  },
  sendAction(action: string): void {
    ipcRenderer.send(PREVIEW_ACTION_CHANNEL, action);
  },
  reportStreamStatus(ok: boolean): void {
    ipcRenderer.send(PREVIEW_STREAM_STATUS_CHANNEL, ok);
  },
});
