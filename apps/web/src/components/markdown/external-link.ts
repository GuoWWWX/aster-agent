import { Globe } from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const FALLBACK_LINK_ICON_MARKUP = renderToStaticMarkup(
  createElement(Globe, { "aria-hidden": true, size: 15, strokeWidth: 1.85 }),
);

const resolvedFaviconByOrigin = new Map<string, string | null>();

function isPublicHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized || normalized === "localhost" || normalized.endsWith(".localhost")) return false;
  if (normalized.startsWith("[") && normalized.endsWith("]")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(normalized)) return false;
  return normalized.includes(".");
}

/** Parses an external HTTP/HTTPS link URL and rejects invalid or local non-web schemes. */
export function parseExternalHttpUrl(href: string): URL | null {
  const trimmed = href.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.hostname.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Resolves primary origin favicon and optional public-domain fallback service URL. */
export function faviconCandidatesForUrl(url: URL): { primary: string; fallback: string | null } {
  const primary = `${url.origin}/favicon.ico`;
  const fallback = isPublicHostname(url.hostname)
    ? `https://icons.duckduckgo.com/ip3/${encodeURIComponent(url.hostname)}.ico`
    : null;
  return { primary, fallback };
}

/** Derives a compact tab title for opening an external link inside the right-sidebar browser. */
export function deriveSideBrowserTabTitle(title: string | undefined, url: string): string {
  const trimmed = title?.trim() ?? "";
  if (trimmed.length > 0) {
    return trimmed.length > 32 ? `${trimmed.slice(0, 31)}…` : trimmed;
  }
  const parsed = parseExternalHttpUrl(url);
  if (parsed !== null) {
    const host = parsed.hostname.replace(/^www\./iu, "");
    if (host.length > 0) return host;
  }
  return "浏览器";
}

/** Renders the leading icon + favicon slot and label wrapper inside an external link anchor. */
export function renderExternalLinkOpen(
  openingTag: string,
  url: URL,
  escapeHtml: (value: string) => string,
): string {
  const { primary, fallback } = faviconCandidatesForUrl(url);
  const fallbackAttr = fallback === null ? "" : ` data-favicon-fallback="${escapeHtml(fallback)}"`;
  return (
    `${openingTag}<span class="agent-markdown__external-link-icon" aria-hidden="true" data-favicon-state="pending" data-favicon-origin="${escapeHtml(url.origin)}">`
    + `<span class="agent-markdown__external-link-fallback">${FALLBACK_LINK_ICON_MARKUP}</span>`
    + `<img class="agent-markdown__external-link-favicon" src="${escapeHtml(primary)}"${fallbackAttr} alt="" width="15" height="15" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    + `</span>&#8288;<span class="agent-markdown__external-link-label">`
  );
}

function faviconIconHost(img: HTMLImageElement): HTMLElement | null {
  return img.closest<HTMLElement>(".agent-markdown__external-link-icon");
}

/** Updates a rendered external link favicon when its image loads cleanly. */
export function handleExternalLinkFaviconLoad(img: HTMLImageElement): void {
  const host = faviconIconHost(img);
  if (host === null) return;
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    const origin = host.dataset.faviconOrigin;
    const loadedSrc = img.currentSrc || img.src;
    if (origin && loadedSrc) resolvedFaviconByOrigin.set(origin, loadedSrc);
    host.dataset.faviconState = "loaded";
    return;
  }
  handleExternalLinkFaviconError(img);
}

/** Advances a failed favicon image to its secondary source or reveals the fallback icon. */
export function handleExternalLinkFaviconError(img: HTMLImageElement): void {
  const host = faviconIconHost(img);
  if (host === null) return;
  const fallback = img.dataset.faviconFallback;
  if (fallback && img.dataset.faviconFallbackTried !== "true") {
    img.dataset.faviconFallbackTried = "true";
    img.src = fallback;
    host.dataset.faviconState = "pending";
    return;
  }
  const origin = host.dataset.faviconOrigin;
  if (origin) resolvedFaviconByOrigin.set(origin, null);
  host.dataset.faviconState = "error";
}

/** Synchronizes cached or already-complete favicons across a rendered Markdown host. */
export function syncExternalLinkFavicons(container: HTMLElement): void {
  for (const img of container.querySelectorAll<HTMLImageElement>("img.agent-markdown__external-link-favicon")) {
    const host = faviconIconHost(img);
    if (host === null) continue;
    const origin = host.dataset.faviconOrigin;
    if (origin && resolvedFaviconByOrigin.has(origin)) {
      const cached = resolvedFaviconByOrigin.get(origin);
      if (cached === null) {
        host.dataset.faviconState = "error";
        continue;
      }
      if (cached !== undefined && img.getAttribute("src") !== cached && img.src !== cached) {
        img.src = cached;
        host.dataset.faviconState = "pending";
      }
    }
    if (img.complete) {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        handleExternalLinkFaviconLoad(img);
      } else if (host.dataset.faviconState === "pending") {
        handleExternalLinkFaviconError(img);
      }
    }
  }
}

/** Clears the runtime favicon resolution cache (used in tests). */
export function clearExternalLinkFaviconCache(): void {
  resolvedFaviconByOrigin.clear();
}

/** Opens a validated HTTP/HTTPS URL in the system default browser via `window.open`. */
export function openExternalUrlInDefaultBrowser(url: string): boolean {
  const parsed = parseExternalHttpUrl(url);
  if (parsed === null) return false;
  window.open(parsed.toString(), "_blank", "noopener,noreferrer");
  return true;
}
