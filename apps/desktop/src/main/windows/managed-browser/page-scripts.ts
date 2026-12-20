import type { Session, WebContents } from "electron";
import {
  MAX_BROWSER_OBSERVATION_ELEMENTS,
  MAX_BROWSER_OBSERVATION_TEXT_CHARS,
} from "./contracts.js";

const configuredBrowserSessions = new WeakSet<Session>();

export async function applyManagedBrowserColorScheme(
  webContents: WebContents,
  colorScheme: "dark" | "light",
  automaticDarkMode: boolean,
  navigateUrl?: string,
  reload = false,
): Promise<void> {
  const browserDebugger = webContents.debugger;
  if (!browserDebugger.isAttached()) browserDebugger.attach("1.3");
  await browserDebugger.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: colorScheme }],
  });
  await browserDebugger.sendCommand(
    "Emulation.setAutoDarkModeOverride",
    // HTML deliveries retain authored colors, matching their in-conversation iframe.
    colorScheme === "dark" ? { enabled: automaticDarkMode } : {},
  );
  if (colorScheme === "light" && browserDebugger.isAttached()) browserDebugger.detach();
  if (navigateUrl !== undefined) await webContents.loadURL(navigateUrl);
  else if (reload) {
    await new Promise<void>((resolve, reject) => {
      const onNavigate = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        webContents.removeListener("did-navigate", onNavigate);
        reject(new Error("浏览器主题切换超时。"));
      }, 10_000);
      webContents.once("did-navigate", onNavigate);
      webContents.reloadIgnoringCache();
    });
  }
}

export function managedBrowserStartPageScript(): string {
  return `(() => {
    document.documentElement.style.colorScheme = "light dark";
    document.body.innerHTML = \`
      <main class="aster-start-page">
        <div class="aster-start-page__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"></path>
          </svg>
        </div>
        <h1>开始浏览</h1>
        <p>在上方输入网址或搜索内容</p>
        <span>按 Enter 打开页面</span>
      </main>
    \`;
    const style = document.createElement("style");
    style.textContent = \`
      * { box-sizing: border-box; }
      html, body { width: 100%; height: 100%; margin: 0; }
      body {
        overflow: hidden;
        background: #ffffff;
        color: #334155;
        font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif;
      }
      .aster-start-page {
        min-height: 100%;
        display: grid;
        place-content: center;
        justify-items: center;
        padding: 32px;
        transform: translateY(-4vh);
        text-align: center;
      }
      .aster-start-page__icon {
        display: grid;
        width: 56px;
        height: 56px;
        margin-bottom: 18px;
        place-items: center;
        border: 1px solid #dbe3ee;
        border-radius: 18px;
        background: #f8fafc;
        color: #64748b;
      }
      .aster-start-page__icon svg { width: 30px; height: 30px; }
      h1 { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: -0.02em; }
      p { margin: 10px 0 0; color: #64748b; font-size: 14px; }
      span {
        margin-top: 16px;
        padding: 5px 10px;
        border-radius: 999px;
        background: #f1f5f9;
        color: #94a3b8;
        font-size: 12px;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #171717; color: #e5e7eb; }
        .aster-start-page__icon {
          border-color: #343434;
          background: #202020;
          color: #a3a3a3;
        }
        p { color: #a3a3a3; }
        span { background: #242424; color: #737373; }
      }
    \`;
    document.head.replaceChildren(style);
    document.title = "新标签页";
  })()`;
}

export function browserObservationScript(sequence: number, includeElements = true): string {
  return `(() => {
    const maxElements = ${MAX_BROWSER_OBSERVATION_ELEMENTS};
    const maxText = ${MAX_BROWSER_OBSERVATION_TEXT_CHARS};
    const textFor = (element) => {
      const labelledBy = element.getAttribute("aria-labelledby")?.split(/\\s+/)
        .map(id => document.getElementById(id)?.innerText).filter(Boolean).join(" ");
      const labels = element.labels ? Array.from(element.labels, label => label.innerText).join(" ") : "";
      const caption = element.getAttribute("aria-label") || labelledBy || labels.trim()
        || element.getAttribute("placeholder") || element.getAttribute("title");
      const fallback = element.matches("input, textarea, select") ? "" : element.innerText || element.textContent;
      return String(caption || fallback || "").replace(/\\s+/g, " ").trim().slice(0, 1200);
    };
    const describeControl = element => {
      const details = {};
      if (element instanceof HTMLInputElement) details.inputType = element.type;
      if (element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement
        && ["text", "number", "email", "tel", "url", "search"].includes(element.type))) {
        details.hasValue = element.value.length > 0;
      }
      if (element.matches(":disabled, [aria-disabled=true]")) details.disabled = true;
      if (element.readOnly || element.getAttribute("aria-readonly") === "true") details.readOnly = true;
      if (element.required || element.getAttribute("aria-required") === "true") details.required = true;
      if (element.matches("input[type=radio], input[type=checkbox]")) details.checked = element.checked;
      else if (element.hasAttribute("aria-checked")) details.checked = element.getAttribute("aria-checked") === "true";
      if (element.hasAttribute("aria-expanded")) details.expanded = element.getAttribute("aria-expanded") === "true";
      if (element instanceof HTMLSelectElement) {
        details.selected = Array.from(element.selectedOptions, option => option.label).join(", ").slice(0, 160);
        details.options = [];
        for (const option of element.options) {
          if (option.hidden || option.matches(":disabled")) continue;
          if (details.options.length === 16) { details.optionsTruncated = true; break; }
          details.options.push(option.label.slice(0, 100));
        }
      }
      return details;
    };
    const candidates = !${includeElements} ? [] : document.querySelectorAll(
      "a, button, input, textarea, select, summary, label, [contenteditable='true'], [onclick], [tabindex]:not([tabindex='-1']), [role='button'], [role='link'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab'], [role='menuitem'], [role='option'], [role='slider'], [role='treeitem'], [role='combobox'], [role='listbox'], [role='textbox'], [role='spinbutton']"
    );
    // Prioritize the viewport before applying the element cap. Read layout before setting refs.
    const visible = [], outside = [];
    for (const element of candidates) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || window.getComputedStyle(element).visibility === "hidden") continue;
      if (rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth) {
        visible.push({ element, rect });
        if (visible.length === maxElements) break;
      } else if (outside.length < maxElements) outside.push({ element, rect });
    }
    const elements = visible.concat(outside).slice(0, maxElements).map(({element, rect}, index) => {
      const id = "agent-${sequence}-" + index;
      return {
        bounds: { height: rect.height, width: rect.width, x: rect.x, y: rect.y },
        id,
        name: String(element.getAttribute("name") || "").slice(0, 800),
        role: String(element.getAttribute("role") || element.tagName.toLowerCase()).slice(0, 80),
        tagName: element.tagName.toLowerCase().slice(0, 80),
        text: textFor(element),
        ...describeControl(element),
      };
    });
    elements.forEach(({ id }, index) => {
      (visible[index] ?? outside[index - visible.length]).element.setAttribute("data-agent-browser-ref", id);
    });
    const bodyText = String(document.body?.innerText || "").replace(/\\s+\\n/g, "\\n").trim();
    return {
      elements,
      text: bodyText.slice(0, maxText),
      textTruncated: bodyText.length > maxText,
      title: String(document.title || "").slice(0, 1024),
      url: String(location.href || "").slice(0, 8192),
      viewport: { height: window.innerHeight, width: window.innerWidth },
    };
  })()`;
}

export function browserElementActionScript(
  elementId: string,
  action: "fill" | "select",
  value?: string,
): string {
  return `(() => {
    const id = ${JSON.stringify(elementId)};
    const element = Array.from(document.querySelectorAll("[data-agent-browser-ref]")).find(
      (candidate) => candidate.getAttribute("data-agent-browser-ref") === id,
    );
    if (!(element instanceof HTMLElement)) throw new Error("Browser element reference is stale. Observe the page again.");
    if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") {
      throw new Error("The browser element is disabled.");
    }
    element.scrollIntoView({ block: "center", inline: "nearest" });
    if (element.readOnly || element.getAttribute("aria-readonly") === "true" || element.matches(":disabled")) {
      throw new Error("The browser element is read-only or disabled.");
    }
    element.focus({ preventScroll: true });
    const action = ${JSON.stringify(action)};
    const value = ${JSON.stringify(value ?? "")};
    if (action === "select") {
      if (!(element instanceof HTMLSelectElement)) throw new Error("The selected browser element is not a select control.");
      const options = Array.from(element.options);
      let option = options.find(candidate => candidate.value === value);
      if (!option) {
        const matches = options.filter(candidate => candidate.label.trim() === value.trim() && !candidate.hidden && !candidate.matches(":disabled"));
        if (matches.length !== 1) throw new Error("Provide the exact value or a unique enabled option label.");
        option = matches[0];
      }
      if (option.matches(":disabled") || option.hidden) throw new Error("The requested select option is disabled.");
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      if (setter === undefined) throw new Error("The selected browser element cannot be updated.");
      setter.call(element, option.value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      if (element.isConnected && !option.selected) throw new Error("Selection was not retained. Observe the current state.");
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 ? {
        x: Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2)),
        y: Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2)),
      } : null;
    }
    if (element instanceof HTMLInputElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter === undefined) throw new Error("The selected browser element cannot be updated.");
      setter.call(element, value);
    } else if (element instanceof HTMLTextAreaElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (setter === undefined) throw new Error("The selected browser element cannot be updated.");
      setter.call(element, value);
    } else if (element.isContentEditable) {
      element.textContent = value;
    } else {
      throw new Error("The selected browser element cannot accept text.");
    }
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    if (!element.isConnected) throw new Error("The field was replaced. Observe the new field to verify the input.");
    const retained = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      ? element.value : element.textContent;
    if (retained !== value.replace(/\\r\\n?/g, "\\n")) throw new Error("The field normalized or rejected the input. Observe before retrying.");
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? {
      x: Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2)),
      y: Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2)),
    } : null;
  })()`;
}

export function browserElementPointScript(elementId: string): string {
  return `(() => {
    const id = ${JSON.stringify(elementId)};
    const element = Array.from(document.querySelectorAll("[data-agent-browser-ref]")).find(
      (candidate) => candidate.getAttribute("data-agent-browser-ref") === id,
    );
    if (!(element instanceof HTMLElement)) throw new Error("Browser element reference is stale. Observe the page again.");
    if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") {
      throw new Error("The browser element is disabled.");
    }
    element.scrollIntoView({ block: "center", inline: "nearest" });
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) throw new Error("The browser element is not visible.");
    return {
      x: Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2)),
      y: Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2)),
    };
  })()`;
}

export function installManagedBrowserSessionPolicy(browserSession: Session): void {
  if (configuredBrowserSessions.has(browserSession)) return;
  configuredBrowserSessions.add(browserSession);
  browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
}
