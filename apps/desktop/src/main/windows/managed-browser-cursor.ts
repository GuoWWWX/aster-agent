export type BrowserVirtualCursorAction = {
  kind: "click" | "down" | "move" | "scroll" | "up";
  x: number;
  y: number;
};

const CURSOR_HOST_ID = "__aster_ai_cursor_host__";
const CURSOR_AUTO_HIDE_MS = 2800;

/**
 * Generates an isolated, non-blocking virtual pointer animation script for the managed browser page.
 * Uses DOM node creation (avoiding innerHTML) so pages with Trusted Types CSP accept the overlay.
 */
export function buildCursorActionScript(action: BrowserVirtualCursorAction): string {
  const x = Math.round(action.x * 10) / 10;
  const y = Math.round(action.y * 10) / 10;
  const kind = JSON.stringify(action.kind);
  const hostId = JSON.stringify(CURSOR_HOST_ID);
  return `(() => {
    const root = document.documentElement;
    if (!root) return false;
    const hostId = ${hostId};
    let host = document.getElementById(hostId);
    let state = window.__asterAiCursorState;
    if (!host || !state || !host.isConnected) {
      if (host) host.remove();
      host = document.createElement("div");
      host.id = hostId;
      host.setAttribute("aria-hidden", "true");
      Object.assign(host.style, {
        position: "fixed",
        inset: "0",
        pointerEvents: "none",
        zIndex: "2147483647",
        overflow: "hidden",
        display: "block",
      });
      const shadow = host.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent = \`
        @keyframes aster-cursor-ripple {
          0% { transform: translate(-50%, -50%) scale(0.35); opacity: 0.92; }
          100% { transform: translate(-50%, -50%) scale(1.65); opacity: 0; }
        }
        .pointer {
          position: fixed;
          top: 0;
          left: 0;
          width: 22px;
          height: 24px;
          margin: -2px 0 0 -2px;
          pointer-events: none;
          will-change: transform, opacity;
          transition: transform 115ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
          opacity: 0;
          filter: drop-shadow(0 2px 5px rgba(15, 23, 42, 0.38));
        }
        .pointer[data-visible="1"] { opacity: 1; }
        .pointer[data-pressed="1"] .halo {
          opacity: 1;
          transform: translate(-50%, -50%) scale(1);
        }
        .halo {
          position: fixed;
          top: 0;
          left: 0;
          width: 22px;
          height: 22px;
          border-radius: 999px;
          background: rgba(59, 130, 246, 0.24);
          border: 1.5px solid rgba(59, 130, 246, 0.85);
          transform: translate(-50%, -50%) scale(0.5);
          opacity: 0;
          transition: transform 120ms ease, opacity 120ms ease;
          pointer-events: none;
        }
        .ripple {
          position: fixed;
          top: 0;
          left: 0;
          width: 28px;
          height: 28px;
          border-radius: 999px;
          border: 2px solid #2563eb;
          background: rgba(37, 99, 235, 0.14);
          pointer-events: none;
          opacity: 0;
        }
        .ripple.scroll {
          border-color: #0ea5e9;
          background: rgba(14, 165, 233, 0.14);
        }
        .ripple.animate {
          animation: aster-cursor-ripple 380ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      \`;
      const halo = document.createElement("div");
      halo.className = "halo";
      const ripple = document.createElement("div");
      ripple.className = "ripple";
      const pointer = document.createElement("div");
      pointer.className = "pointer";
      const svgNs = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNs, "svg");
      svg.setAttribute("viewBox", "0 0 20 22");
      svg.setAttribute("width", "22");
      svg.setAttribute("height", "24");
      const path = document.createElementNS(svgNs, "path");
      path.setAttribute("d", "M4.3 3.3 L14.3 11.1 C16.4 12.7 16.0 14.8 13.7 15.2 C10.8 14.9 8.3 15.9 6.5 18.3 C4.7 19.7 3.0 19.1 2.9 16.7 L2.2 4.5 C2.1 2.4 2.8 2.2 4.3 3.3 Z");
      path.setAttribute("fill", "#2563EB");
      path.setAttribute("stroke", "#ffffff");
      path.setAttribute("stroke-width", "2.1");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("stroke-linecap", "round");
      svg.appendChild(path);
      pointer.appendChild(svg);
      shadow.append(style, halo, ripple, pointer);
      root.appendChild(host);
      state = { halo, host, pointer, ripple, timer: 0 };
      window.__asterAiCursorState = state;
    }
    const { halo, pointer, ripple } = state;
    host.style.display = "block";
    const x = ${x};
    const y = ${y};
    const actionKind = ${kind};
    const pos = "translate3d(" + x + "px, " + y + "px, 0)";
    pointer.style.transform = pos;
    pointer.dataset.visible = "1";
    halo.style.left = x + "px";
    halo.style.top = y + "px";
    if (actionKind === "down") {
      pointer.dataset.pressed = "1";
    } else if (actionKind === "up") {
      pointer.dataset.pressed = "0";
    } else if (actionKind === "click" || actionKind === "scroll") {
      pointer.dataset.pressed = "0";
      ripple.className = actionKind === "scroll" ? "ripple scroll" : "ripple";
      ripple.style.left = x + "px";
      ripple.style.top = y + "px";
      void ripple.offsetWidth;
      ripple.classList.add("animate");
    }
    if (state.timer) clearTimeout(state.timer);
    if (pointer.dataset.pressed !== "1") {
      state.timer = setTimeout(() => {
        pointer.dataset.visible = "0";
      }, ${CURSOR_AUTO_HIDE_MS});
    }
    return true;
  })()`;
}

/**
 * Generates a synchronous script that hides or restores the virtual cursor overlay
 * so automated page captures never include overlay cursor chrome.
 */
export function buildCursorVisibilityScript(visible: boolean): string {
  const hostId = JSON.stringify(CURSOR_HOST_ID);
  const displayValue = visible ? "block" : "none";
  return `(() => {
    const host = document.getElementById(${hostId});
    if (!host) return false;
    host.style.display = ${JSON.stringify(displayValue)};
    return true;
  })()`;
}
