import { buildCursorActionScript, type BrowserVirtualCursorAction } from "../managed-browser-cursor.js";

const tabCursor = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 2 20 13.8 13.3 14l3.1 6.2-3.8 1.9-3.1-6.3L4 21Z" fill="#000" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;
const tabIconUrl = "data:image/svg+xml," + encodeURIComponent(tabCursor);
const markerId = "__aster_browser_input_icon__";

export const clearExternalTabIcon = `(() => {
  const link = document.getElementById(${JSON.stringify(markerId)});
  if (link?.getAttribute("href") === ${JSON.stringify(tabIconUrl)}) link.dispatchEvent(new Event("aster-input-end"));
})()`;

// Only add our own temporary icon. Never rewrite the site's icons, including
// changes it makes during a gesture. Pagehide also cleans up cached documents.
const tabActivity = `(() => {
  try {
    const head = document.head;
    if (!head || (location.protocol !== "https:" && location.protocol !== "http:")) return;
    const id = ${JSON.stringify(markerId)};
    const url = ${JSON.stringify(tabIconUrl)};
    const previous = document.getElementById(id);
    if (previous) {
      if (previous.parentNode === head && previous.getAttribute("href") === url) {
        previous.dispatchEvent(new Event("aster-input"));
      }
      return;
    }
    const link = document.createElement("link");
    link.id = id;
    link.rel = "icon";
    link.type = "image/svg+xml";
    link.setAttribute("sizes", "any");
    link.href = url;
    let timer;
    const remove = () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", remove);
      link.removeEventListener("aster-input", refresh);
      link.removeEventListener("aster-input-end", remove);
      link.remove();
    };
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(remove, 2800);
    };
    link.addEventListener("aster-input", refresh);
    link.addEventListener("aster-input-end", remove);
    head.append(link);
    window.addEventListener("pagehide", remove, { once: true });
    refresh();
  } catch {}
})()`;

// Mouse feedback and tab indication travel in the same CDP evaluation.
// Keyboard actions do not invent a pointer position on the page.
export function externalCursorScript(action?: BrowserVirtualCursorAction): string {
  return action === undefined ? tabActivity : `${tabActivity};\n${buildCursorActionScript(action)}`;
}
