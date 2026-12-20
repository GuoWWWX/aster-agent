import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@agent/protocol/preload";

type GuestRequest = { id: string; partition: string } | { id: string; remove: true };

/** Guest elements stay mounted across tab switches. Chromium resolves their
 * position and size against the active React surface during the same layout. */
export function installGuestElements(): void {
  const elements = new Map<string, HTMLElement>();
  ipcRenderer.on(IPC_CHANNELS.managedBrowserGuest, (_event, input: GuestRequest) => {
    if ("remove" in input) {
      elements.get(input.id)?.remove();
      elements.delete(input.id);
      return;
    }
    if (!document.body || elements.has(input.id)) return;
    const guest = document.createElement("webview");
    guest.id = "aster-browser-" + input.id;
    guest.setAttribute("partition", input.partition);
    guest.setAttribute("src", "about:blank#aster-browser-" + input.id);
    guest.setAttribute("aria-label", "网页内容");
    guest.style.cssText = [
      "position:fixed",
      "top:anchor(top,0px)", "left:anchor(left,0px)",
      "width:anchor-size(width,0px)", "height:anchor-size(height,0px)",
      "min-width:0", "min-height:0", "overflow:hidden", "position-visibility:anchors-visible",
    ].join(";");
    elements.set(input.id, guest);
    document.body.append(guest);
  });
}
