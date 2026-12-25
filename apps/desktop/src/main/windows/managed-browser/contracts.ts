import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  app,
  type BrowserWindow,
  type Rectangle,
  type WebContentsView,
} from "electron";
import type {
  BrowserConfiguration,
  ManagedBrowserBoundsInput,
  ManagedBrowserCommandInput,
  ManagedBrowserEvent,
  ManagedBrowserNavigateInput,
  ManagedBrowserOpenInput,
  ManagedBrowserReferenceInput,
  ManagedBrowserSession,
  ManagedBrowserSnapshot,
} from "@agent/protocol";
import { z } from "zod";
import type { BrowserPasswordStore } from "../../settings/browser-password-store.js";
import type { ManagedBrowserMenuSurface } from "../managed-browser-menu.js";

export const MANAGED_BROWSER_PARTITION = "persist:aster-managed-browser";
export const TITLEBAR_HEIGHT = 36;
export const RIGHT_SIDEBAR_HIDE_BREAKPOINT_WIDTH = 1180;
export const RIGHT_SIDEBAR_MIN_WIDTH = 320;
export const RIGHT_SIDEBAR_MAIN_RESERVED_WIDTH = 360;
export const MANAGED_BROWSER_ZOOM_BASE_FACTOR = 0.8;
export const ZOOM_PERCENT_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500] as const;
export const SEARCH_ENGINE_URLS: Record<BrowserConfiguration["searchEngine"], string> = {
  baidu: "https://www.baidu.com/s",
  bing: "https://www.bing.com/search",
  duckduckgo: "https://duckduckgo.com/",
  google: "https://www.google.com/search",
};

export type BrowserPageState = Omit<ManagedBrowserSession, "sessionId">;
export type BrowserEventListener = (event: ManagedBrowserEvent) => void;
export type BrowserDownload = {
  fileName: string;
  receivedBytes: number;
  savePath: string;
  state: "cancelled" | "completed" | "interrupted" | "progressing";
  totalBytes: number;
};
export type BrowserHistoryEntry = {
  title: string;
  url: string;
  visitedAt: string;
};
export type BrowserMenuOverlay = {
  activeMatchOrdinal: number;
  anchorX: number;
  anchorY: number;
  kind: ManagedBrowserMenuSurface["kind"];
  matches: number;
  query: string;
  renderVersion: number;
  sessionId: string;
  view: WebContentsView;
};
export type BrowserMenuCommandInput = Extract<
  ManagedBrowserCommandInput,
  { command: "showDownloads" | "showFind" | "showMenu" }
>;

export type BrowserFindResult = { activeMatchOrdinal: number; matches: number };
export type BrowserPageShortcuts = {
  onFind: () => void;
  onGlobalSearch: () => void;
  onQuoteSelection: (payload: { pageTitle: string; pageUrl: string; text: string }) => void;
};

export const MAX_BROWSER_OBSERVATION_ELEMENTS = 200;
export const MAX_BROWSER_OBSERVATION_TEXT_CHARS = 24_000;

export const browserAutomationElementSchema = z.object({
  bounds: z.object({
    height: z.number().nonnegative(),
    width: z.number().nonnegative(),
    x: z.number(),
    y: z.number(),
  }).strict(),
  id: z.string().min(1).max(120),
  name: z.string().max(800),
  role: z.string().max(80),
  tagName: z.string().max(80),
  text: z.string().max(1_200),
  inputType: z.string().max(40).optional(),
  hasValue: z.boolean().optional(),
  disabled: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  required: z.boolean().optional(),
  checked: z.boolean().optional(),
  expanded: z.boolean().optional(),
  selected: z.string().max(160).optional(),
  options: z.array(z.string().max(100)).max(16).optional(),
  optionsTruncated: z.boolean().optional(),
}).strict();

export const managedBrowserObservationSchema = z.object({
  elements: z.array(browserAutomationElementSchema).max(MAX_BROWSER_OBSERVATION_ELEMENTS),
  text: z.string().max(MAX_BROWSER_OBSERVATION_TEXT_CHARS),
  textTruncated: z.boolean(),
  title: z.string().max(1_024),
  url: z.string().max(8_192),
  viewport: z.object({
    height: z.number().int().positive(),
    width: z.number().int().positive(),
  }).strict(),
}).strict();

export const browserAutomationPointSchema = z.object({
  x: z.number().finite().nonnegative(),
  y: z.number().finite().nonnegative(),
}).strict();

export const browserAutomationViewportSchema = z.object({
  height: z.number().int().positive(),
  width: z.number().int().positive(),
}).strict();

export type ManagedBrowserAutomationElement = z.infer<typeof browserAutomationElementSchema>;
export type ManagedBrowserObservation = z.infer<typeof managedBrowserObservationSchema>;

export function managedBrowserZoomFactor(zoomPercent: number): number {
  return zoomPercent / 100 * MANAGED_BROWSER_ZOOM_BASE_FACTOR;
}

export type ManagedBrowserInteraction =
  | {
      button: "left" | "middle" | "right";
      clickCount: 1 | 2;
      elementId?: string;
      kind: "click";
      x?: number;
      y?: number;
    }
  | { elementId?: string; kind: "move"; x?: number; y?: number }
  | { button: "left" | "middle" | "right"; kind: "mouseDown"; x: number; y: number }
  | { button: "left" | "middle" | "right"; kind: "mouseUp"; x: number; y: number }
  | { button: "left" | "middle" | "right"; kind: "drag"; path: Array<{ x: number; y: number }> }
  | { kind: "fill"; elementId: string; text: string }
  | { kind: "select"; elementId: string; value: string }
  | { kind: "type"; text: string }
  | { key: string; kind: "key"; modifiers: Array<"alt" | "control" | "meta" | "shift"> }
  | { kind: "scroll"; deltaX: number; deltaY: number; x?: number; y?: number };

export type ManagedBrowserAutomationPort = {
  listForConversation?(conversationId: string): ManagedBrowserSession[];
  back(input: ManagedBrowserReferenceInput): void;
  capture(input: ManagedBrowserReferenceInput): Promise<ManagedBrowserSnapshot>;
  close(input: ManagedBrowserReferenceInput): void;
  forward(input: ManagedBrowserReferenceInput): void;
  getSession(input: ManagedBrowserReferenceInput): ManagedBrowserSession;
  interact(input: ManagedBrowserInteraction & ManagedBrowserReferenceInput): Promise<void>;
  navigate(input: ManagedBrowserNavigateInput): Promise<void>;
  observe(input: ManagedBrowserReferenceInput): Promise<ManagedBrowserObservation>;
  open(input: ManagedBrowserOpenInput, options?: BackgroundBrowserOptions): Promise<ManagedBrowserSession>;
  reload(input: ManagedBrowserReferenceInput): Promise<void>;
  stop(input: ManagedBrowserReferenceInput): void;
};

export type ManagedBrowserPage = {
  back(): void;
  capture(): Promise<ManagedBrowserSnapshot>;
  clearBrowsingData(): Promise<void>;
  confirmCertificate?(): Promise<void>;
  close(): void;
  forward(): void;
  getDownloads(): readonly BrowserDownload[];
  getHistory(): readonly BrowserHistoryEntry[];
  getState(): BrowserPageState;
  findInPage(query: string, options?: { findNext?: boolean; forward?: boolean }): void;
  load(url: string): Promise<void>;
  onError(listener: (message: string) => void): () => void;
  onFindResult(listener: (result: BrowserFindResult) => void): () => void;
  onStateChanged(listener: () => void): () => void;
  openDevTools(): void;
  interact?(input: ManagedBrowserInteraction): Promise<void>;
  observe?(): Promise<ManagedBrowserObservation>;
  print(): Promise<void>;
  reload(): Promise<void>;
  saveScreenshot(): Promise<void>;
  setAskForDownloadLocation(enabled: boolean): void;
  setDownloadDirectory(directory: string): void;
  setSavePasswords(enabled: boolean): void;
  setBounds(bounds: Rectangle): void;
  setColorScheme(colorScheme: "light" | "dark"): Promise<void>;
  setVisible(visible: boolean): void;
  setZoomPercent(percent: number): void;
  showStartPage(): Promise<void>;
  stop(): void;
  stopFindInPage(): void;
  toggleDeviceToolbar(): void;
  zoomIn(): void;
  zoomOut(): void;
};

export type BrowserViewport = { width: number; height: number };
export type BackgroundBrowserOptions = { background?: BrowserViewport; isolated?: boolean; signal?: AbortSignal };
export type BrowserPageFactory = (
  window: BrowserWindow,
  shortcuts: BrowserPageShortcuts,
  passwords?: BrowserPasswordStore,
  isolated?: boolean,
  background?: BrowserViewport,
  guest?: import("./guest-host.js").BrowserGuest,
) => ManagedBrowserPage;

export type BrowserLayoutAnchor = {
  bottomInset: number;
  rightInset: number;
  top: number;
  width: number;
};

export type ActiveBrowserSession = {
  conversationId: string | null;
  onClose?: () => void;
  background: boolean;
  disposeAbort: () => void;
  embedded?: boolean;
  bounds: Rectangle | null;
  layoutAnchor: BrowserLayoutAnchor | null;
  visible: boolean;
  disposeError: () => void;
  disposeFindResult: () => void;
  disposeState: () => void;
  page: ManagedBrowserPage;
};

export function isCancelledBrowserAction(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return typeof error === "object"
    && error !== null
    && "code" in error
    && error.code === "ERR_ABORTED";
}

export function normalizeManagedBrowserUrl(value: string): string {
  const trimmed = value.trim();
  const withScheme = /^[a-z][a-z\d+.-]*:/iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("请输入有效的网址。");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new Error("内置浏览器只允许不含凭据的 HTTP/HTTPS 地址。");
  }
  return url.href;
}

export function resolveManagedBrowserAddress(
  value: string,
  searchEngine: BrowserConfiguration["searchEngine"] = "google",
): string {
  const trimmed = value.trim();
  if (isLikelyBrowserHost(trimmed)) {
    return normalizeManagedBrowserUrl(`https://${trimmed}`);
  }
  if (/^[a-z][a-z\d+.-]*:/iu.test(trimmed)) {
    return normalizeManagedBrowserUrl(trimmed);
  }
  const searchUrl = new URL(SEARCH_ENGINE_URLS[searchEngine]);
  searchUrl.searchParams.set(searchEngine === "baidu" ? "wd" : "q", trimmed);
  return searchUrl.href;
}

export function isGoogleVerificationPage(url: URL): boolean {
  return url.origin === "https://www.google.com" && url.pathname === "/sorry/index";
}

/** Only forward the search terms, never verification tokens or an arbitrary redirect. */
export function externalBrowserAddress(page: URL): string {
  if (!isGoogleVerificationPage(page)) return page.href;
  const next = URL.parse(page.searchParams.get("continue") ?? "");
  const query = next?.searchParams.get("q");
  if (!next || next.origin !== page.origin || next.pathname !== "/search" || !query) {
    return "https://www.google.com/";
  }
  const search = new URL(SEARCH_ENGINE_URLS.google);
  search.searchParams.set("q", query);
  return search.href;
}

export async function reloadManagedBrowserPage(
  currentUrl: string,
  nativeReload: () => void,
  restoreStartPage: () => Promise<void>,
): Promise<void> {
  if (currentUrl === "about:blank") {
    await restoreStartPage();
    return;
  }
  nativeReload();
}

function isLikelyBrowserHost(value: string): boolean {
  if (value.length === 0 || /\s/u.test(value)) return false;
  try {
    const hostname = new URL(`https://${value}`).hostname.toLowerCase();
    return hostname === "localhost"
      || hostname.endsWith(".localhost")
      || hostname.includes(".")
      || hostname.includes(":");
  } catch {
    return false;
  }
}

export function adjacentZoomPercent(current: number, direction: "in" | "out"): number {
  if (direction === "in") {
    return ZOOM_PERCENT_STEPS.find((candidate) => candidate > current) ?? 500;
  }
  return [...ZOOM_PERCENT_STEPS].reverse().find((candidate) => candidate < current) ?? 25;
}

export function resolveBrowserDownloadPath(
  fileName: string,
  downloads: readonly BrowserDownload[],
  directory: string = app.getPath("downloads"),
): string {
  const safeFileName = path.basename(fileName) || "download";
  const parsed = path.parse(safeFileName);
  const reservedPaths = new Set(downloads.map((download) => download.savePath.toLocaleLowerCase("en-US")));
  for (let index = 0; index < 1_000; index++) {
    const candidateName = index === 0
      ? safeFileName
      : `${parsed.name} (${index})${parsed.ext}`;
    const candidatePath = path.join(directory, candidateName);
    if (!existsSync(candidatePath) && !reservedPaths.has(candidatePath.toLocaleLowerCase("en-US"))) {
      return candidatePath;
    }
  }
  return path.join(directory, `${randomUUID()}-${safeFileName}`);
}

export type { ManagedBrowserBoundsInput };
