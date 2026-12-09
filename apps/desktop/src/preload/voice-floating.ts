import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

const VOICE_FLOATING_STATE_CHANNEL = "voice.floating.state";
const VOICE_FLOATING_ACTION_CHANNEL = "voice.floating.action";

contextBridge.exposeInMainWorld("voiceFloatingBridge", {
  onState(listener: (state: unknown) => void): () => void {
    const handle = (_event: IpcRendererEvent, value: unknown): void => {
      listener(value);
    };
    ipcRenderer.on(VOICE_FLOATING_STATE_CHANNEL, handle);
    return () => ipcRenderer.removeListener(VOICE_FLOATING_STATE_CHANNEL, handle);
  },
  sendAction(action: string): void {
    ipcRenderer.send(VOICE_FLOATING_ACTION_CHANNEL, action);
  },
});
