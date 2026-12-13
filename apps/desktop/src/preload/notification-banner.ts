import { ipcRenderer } from "electron";
import { BANNER_DATA, BANNER_EVENT, type BannerEvent, type NotificationBanner } from "../shared/notification-banner.js";

function post(event: BannerEvent): void {
  ipcRenderer.send(BANNER_EVENT, event);
}

const approvalIcons = {
  deny: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9l6 6m0-6-6 6",
  approve: "M4 12.5 9.5 18 20 6.5",
  remember: "M12 2c3 2 5 3 8.5 3v6c0 5.5-3.5 9-8.5 11-5-2-8.5-5.5-8.5-11V5C7 5 9 4 12 2ZM8.5 12l2.5 2.5 5-5",
};

function approvalIcon(name: keyof typeof approvalIcons): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", approvalIcons[name]);
  svg.append(path);
  return svg;
}

let previous: AbortController | null = null;
ipcRenderer.on(BANNER_DATA, (_event, card: NotificationBanner | null) => {
  previous?.abort();
  const input = document.querySelector<HTMLInputElement>("#input")!;
  const choices = document.getElementById("choices")!;
  input.blur();
  input.value = "";
  choices.replaceChildren();
  if (!card) return;
  const session = new AbortController();
  previous = session;
  const { signal } = session;
  const { id } = card;
  const send = document.querySelector<HTMLButtonElement>("#send")!;
  const content = document.getElementById("content")!;
  const logo = document.querySelector<HTMLImageElement>("#logo")!;
  logo.hidden = !card.logo;
  if (card.logo) logo.src = card.logo;
  document.documentElement.dataset.theme = card.theme;
  document.querySelector("article")!.dataset.tone = card.tone;
  document.getElementById("title")!.textContent = card.title;
  document.getElementById("summary")!.textContent = card.summary;
  document.getElementById("badge")!.textContent = card.badge;
  document.getElementById("details")!.hidden = !card.details;
  document.getElementById("link")!.textContent = card.details ?? "";
  document.getElementById("reply")!.hidden = !card.reply;
  input.placeholder = card.reply ?? "";
  send.disabled = true;
  const respond = (event: BannerEvent): void => {
    if (signal.aborted) return;
    session.abort();
    post(event);
  };
  const submit = (): void => {
    const text = input.value.trim();
    if (card.reply && text) respond({ type: "reply", id, text });
  };
  content.title = card.title + " · 打开对话";
  content.addEventListener("click", () => respond({ type: "open", id }), { signal });
  document.getElementById("close")!.addEventListener("click", () => respond({ type: "dismiss", id }), { signal });
  choices.hidden = card.options.length === 0;
  card.options.forEach(({ label, icon }, index) => {
    const button = document.createElement("button");
    if (icon) {
      button.dataset.icon = icon;
      button.setAttribute("aria-label", label);
      button.append(approvalIcon(icon));
    } else {
      button.textContent = label;
    }
    button.addEventListener("click", () => respond({ type: "choice", id, index }), { signal });
    choices.append(button);
  });
  send.addEventListener("click", submit, { signal });
  input.addEventListener("input", () => { send.disabled = !input.value.trim(); }, { signal });
  document.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") respond({ type: "dismiss", id });
    if (event.key === "Enter" && event.target === input) { event.preventDefault(); submit(); }
  }, { signal });

  let timeout: number | undefined;
  let hovered = false;
  const schedule = (): void => {
    clearTimeout(timeout);
    if (signal.aborted || hovered || input.value || document.hasFocus()) return;
    timeout = window.setTimeout(() => respond({ type: "timeout", id }), card.tone === "result" ? 7500 : 16000);
  };
  document.addEventListener("pointerenter", () => { hovered = true; schedule(); }, { signal });
  document.addEventListener("pointerleave", () => { hovered = false; schedule(); }, { signal });
  window.addEventListener("focus", schedule, { signal });
  window.addEventListener("blur", schedule, { signal });
  signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
  schedule();
  post({ type: "ready", id, height: Math.ceil(document.body.getBoundingClientRect().height) });
});
