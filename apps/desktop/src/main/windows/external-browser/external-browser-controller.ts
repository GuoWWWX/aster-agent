import { spawn, type ChildProcess } from "node:child_process";
import { BrowserCertificateWaits, type BrowserWaitContext } from "./browser-certificate-waits.js";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { LocalBrowserCdpPluginConfig, LocalBrowserTarget, ManagedBrowserSnapshot } from "@agent/protocol";
import {
  browserAutomationPointSchema,
  browserAutomationViewportSchema,
  managedBrowserObservationSchema,
  type ManagedBrowserObservation,
} from "../managed-browser/contracts.js";
import {
  browserElementActionScript,
  browserElementPointScript,
  browserObservationScript,
} from "../managed-browser/page-scripts.js";
import { buildCursorVisibilityScript } from "../managed-browser-cursor.js";
import { runningChromeEndpoint } from "./running-chrome.js";
import {
  discoverInstalledBrowsers,
  selectBrowserExecutable,
  type BrowserDiscoveryDeps,
  type DetectedLocalBrowser,
} from "./browser-discovery.js";
import {
  CdpConnection,
  fetchCdpVersion,
  validateLoopbackWebSocketUrl,
  type CdpClientDependencies,
} from "./cdp-client.js";
import {
  dispatchCdpKey,
  dispatchCdpMouseButton,
  dispatchCdpMouseClick,
  dispatchCdpMouseMove,
  dispatchCdpScroll,
  dispatchCdpDrag,
  dispatchCdpType,
  showCdpVirtualCursor,
  type CdpKeyModifier,
  type CdpMouseButton,
} from "./cdp-input-helpers.js";

export const EXTERNAL_BROWSER_ID_PREFIX = "ext:";
const DEVTOOLS_ACTIVE_PORT_FILE = "DevToolsActivePort";

export type ExternalBrowserErrorCode =
  | "EXTERNAL_BROWSER_NOT_FOUND"
  | "EXTERNAL_BROWSER_CDP_UNREACHABLE"
  | "EXTERNAL_BROWSER_LAUNCH_FAILED"
  | "EXTERNAL_BROWSER_TAB_NOT_FOUND"
  | "EXTERNAL_BROWSER_INVALID_URL";

export class ExternalBrowserError extends Error {
  public constructor(
    public readonly code: ExternalBrowserErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ExternalBrowserError";
  }
}

export type ExternalBrowserTab = {
  readonly browserId: string;
  readonly browserName: string;
  readonly surface: "external_cdp";
  readonly targetId: string;
  readonly title: string;
  readonly url: string;
};

export type ExternalBrowserStatus = {
  readonly browserName: string | null;
  readonly connected: boolean;
  readonly connectionMode: LocalBrowserCdpPluginConfig["connectionMode"];
  readonly connectionKind?: "current_chrome" | "managed" | "cdp_endpoint" | null;
  readonly ignoreCertificateErrors: boolean;
  readonly installedBrowsers: readonly DetectedLocalBrowser[];
  readonly keepOpenOnFinish: boolean;
  readonly surface: "external_cdp";
};

export type ExternalBrowserSpawnProcess = (
  command: string,
  args: readonly string[],
  options: {
    detached: boolean;
    stdio: "ignore";
    windowsHide: boolean;
  },
) => ChildProcess;

export type ExternalBrowserControllerDeps = {
  readonly discoveryDeps?: BrowserDiscoveryDeps;
  readonly cdpDeps?: CdpClientDependencies;
  readonly onChromeApprovalPending?: () => void;
  readonly headless?: boolean;
  readonly profilesRootPath: string;
  readonly getConfig: () => LocalBrowserCdpPluginConfig;
  readonly spawnProcess?: ExternalBrowserSpawnProcess;
};

type CdpTargetInfo = {
  readonly targetId: string;
  readonly title: string;
  readonly type: string;
  readonly url: string;
};

/** Validates and normalizes an external HTTP/HTTPS navigation URL, blocking unsafe schemes/credentials. */
export function normalizeExternalBrowserUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new ExternalBrowserError("EXTERNAL_BROWSER_INVALID_URL", "网址不能为空。");
  }
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(candidate)) {
    if (/\s/u.test(candidate)) {
      throw new ExternalBrowserError("EXTERNAL_BROWSER_INVALID_URL", "网址格式不正确。");
    }
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ExternalBrowserError("EXTERNAL_BROWSER_INVALID_URL", "无法解析该网址。");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ExternalBrowserError(
      "EXTERNAL_BROWSER_INVALID_URL",
      `外部浏览器仅支持打开 http:// 或 https:// 网页（收到 ${parsed.protocol}）。`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new ExternalBrowserError(
      "EXTERNAL_BROWSER_INVALID_URL",
      "为避免凭据泄露，外部浏览器地址不能内嵌用户名或密码。",
    );
  }
  return parsed.toString();
}

function stripExternalPrefix(browserId: string): string {
  return browserId.startsWith(EXTERNAL_BROWSER_ID_PREFIX)
    ? browserId.slice(EXTERNAL_BROWSER_ID_PREFIX.length)
    : browserId;
}

function toExternalBrowserId(targetId: string): string {
  return `${EXTERNAL_BROWSER_ID_PREFIX}${targetId}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error("浏览器操作已取消。"));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("浏览器操作已取消。"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseDevToolsActivePort(content: string): string | null {
  const lines = content.trim().split(/\r?\n/u).map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length < 2) return null;
  const port = Number(lines[0]);
  const wsPath = lines[1]!;
  if (!Number.isInteger(port) || port <= 0 || port > 65_535 || !wsPath.startsWith("/devtools/")) {
    return null;
  }
  return validateLoopbackWebSocketUrl(`ws://127.0.0.1:${port}${wsPath}`);
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(new Error("浏览器操作已取消。"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new Error("浏览器操作已取消。"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Manages local Edge/Chrome/Brave desktop browsers natively through Chrome DevTools Protocol (CDP). */
export class ExternalBrowserController {
  private cdp: CdpConnection | null = null;
  private activeBrowserName: string | null = null;
  private connectionConfig: LocalBrowserCdpPluginConfig | null = null;
  private isUserChrome = false;
  private activeProfileDir: string | null = null;
  private launchedChild: ChildProcess | null = null;
  private appliedIgnoreCertErrors: boolean | null = null;
  private pendingConnect: Promise<{ cdp: CdpConnection; freshLaunch: boolean }> | null = null;
  private pendingEndpoint: { controller: AbortController; users: number } | null = null;
  private readonly pendingAttaches = new Map<string, Promise<string>>();
  private readonly targetSessions = new Map<string, string>();
  private observationSequence = 0;
  private readonly certificateWaits = new BrowserCertificateWaits();

  public constructor(private readonly deps: ExternalBrowserControllerDeps) {}

  private releaseChangedConnection(): void {
    const previous = this.connectionConfig;
    if (!previous || !this.cdp) return;
    const next = this.deps.getConfig();
    if (previous.connectionMode !== next.connectionMode || previous.browserTarget !== next.browserTarget
      || (next.connectionMode === "cdp_endpoint" && previous.cdpEndpointUrl !== next.cdpEndpointUrl)
      || (next.connectionMode === "managed" && next.browserTarget === "custom" && previous.customExecutablePath !== next.customExecutablePath)) {
      this.disconnect();
    }
  }

  public getStatus(): ExternalBrowserStatus {
    this.releaseChangedConnection();
    const config = this.deps.getConfig();
    const installedBrowsers = discoverInstalledBrowsers({
      customExecutablePath: config.customExecutablePath,
      ...this.deps.discoveryDeps,
    });
    const connected = this.cdp?.isOpen() ?? false;
    return {
      browserName: connected ? (this.activeBrowserName ?? "Chromium")
        : (config.browserTarget === "auto" ? installedBrowsers[0] : installedBrowsers.find(b => b.id === config.browserTarget))?.name ?? null,
      connectionKind: connected ? (this.isUserChrome ? "current_chrome" : config.connectionMode) : null,
      connected,
      connectionMode: config.connectionMode,
      ignoreCertificateErrors: !this.isUserChrome && config.ignoreCertificateErrors,
      installedBrowsers,
      keepOpenOnFinish: config.keepOpenOnFinish,
      surface: "external_cdp",
    };
  }

  public disconnect(): void {
    if (this.pendingEndpoint) {
      this.pendingEndpoint.controller.abort();
      this.pendingEndpoint = null;
      this.pendingConnect = null;
    }
    this.certificateWaits.clear();
    this.pendingAttaches.clear();
    this.targetSessions.clear();
    this.appliedIgnoreCertErrors = null;
    this.cdp?.close();
    this.cdp = null;
    this.connectionConfig = null;
    this.isUserChrome = false;
    this.activeBrowserName = null;
  }

  public async closeManagedBrowserForTest(): Promise<void> {
    if (this.cdp?.isOpen() && this.connectionConfig?.connectionMode === "managed") {
      await this.cdp.send("Browser.close").catch(() => undefined);
    }
    this.disconnect();
    const child = this.launchedChild;
    this.launchedChild = null;
    if (child !== null && child.exitCode === null) {
      try { child.kill(); } catch { /* Ignore cleanup kill error. */ }
    }
    if (this.activeProfileDir !== null) {
      await rm(this.activeProfileDir, { force: true, recursive: true }).catch(() => undefined);
      this.activeProfileDir = null;
    }
  }

  public async listTabs(
    signal?: AbortSignal,
    preferredBrowser?: Exclude<LocalBrowserTarget, "custom">,
  ): Promise<{ connected: boolean; browserName: string | null; tabs: ExternalBrowserTab[] }> {
    this.releaseChangedConnection();
    const config = this.deps.getConfig();
    if (!this.cdp?.isOpen()) {
      if (config.connectionMode === "cdp_endpoint") {
        try {
          await this.ensureConnected(signal, preferredBrowser);
        } catch {
          return { connected: false, browserName: null, tabs: [] };
        }
      } else {
        const reattached = await this.tryReattachExistingManaged(config, preferredBrowser, signal);
        if (!reattached) {
          return { connected: false, browserName: null, tabs: [] };
        }
      }
    }
    const cdp = this.cdp!;
    const targets = await this.getPageTargets(cdp, signal);
    const browserName = this.activeBrowserName ?? "Chromium";
    return {
      browserName,
      connected: true,
      tabs: targets.map((target) => ({
        browserId: toExternalBrowserId(target.targetId),
        browserName,
        surface: "external_cdp" as const,
        targetId: target.targetId,
        title: target.title,
        url: target.url,
      })),
    };
  }

  public async open(
    input: { browser?: Exclude<LocalBrowserTarget, "custom">; url: string },
    signal?: AbortSignal,
    wait?: BrowserWaitContext,
  ): Promise<ExternalBrowserTab> {
    const url = normalizeExternalBrowserUrl(input.url);
    const { cdp, freshLaunch } = await this.ensureConnected(signal, input.browser);
    const existing = wait && this.certificateWaits.find(wait.conversationId, url);
    let targetId = existing?.targetId;

    if (freshLaunch) {
      const existingPages = await this.getPageTargets(cdp, signal);
      if (existingPages.length === 1 && existingPages[0]!.url === "about:blank") {
        targetId = existingPages[0]!.targetId;
      }
    }

    if (targetId === undefined) {
      const created = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }, undefined, signal);
      targetId = created.targetId;
    }

    const sessionId = existing?.sessionId ?? await this.ensureTargetSession(targetId, signal);
    if (existing && wait) await this.certificateWaits.wait(cdp, existing, wait, signal);
    else await this.navigateSession(cdp, sessionId, url, signal, wait, targetId);
    if (!existing) await cdp.send("Target.activateTarget", { targetId }, undefined, signal).catch(() => undefined);
    const info = await this.readSessionPageInfo(cdp, sessionId, signal);

    return {
      browserId: toExternalBrowserId(targetId),
      browserName: this.activeBrowserName ?? "Chromium",
      surface: "external_cdp",
      targetId,
      title: info.title,
      url: info.url,
    };
  }

  public async observeDom(browserId: string, signal?: AbortSignal, includeElements = true): Promise<ManagedBrowserObservation> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    return this.readDom(sessionId, signal, includeElements);
  }

  private async readDom(sessionId: string, signal: AbortSignal | undefined, includeElements = true): Promise<ManagedBrowserObservation> {
    return managedBrowserObservationSchema.parse(
      await this.evaluateValue(this.cdp!, sessionId, browserObservationScript(++this.observationSequence, includeElements), signal),
    );
  }

  public async observe(
    browserId: string,
    signal?: AbortSignal,
  ): Promise<{ browserName: string; observation: ManagedBrowserObservation; snapshot: ManagedBrowserSnapshot }> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const cdp = this.cdp!;
    const observation = await this.readDom(sessionId, signal);
    const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 85 }, sessionId, signal);
    return {
      browserName: this.activeBrowserName ?? "Chromium",
      observation,
      snapshot: {
        data: shot.data,
        height: observation.viewport.height,
        mimeType: "image/jpeg",
        width: observation.viewport.width,
      },
    };
  }

  public async linkedPage(browserId: string, activate = false, signal?: AbortSignal): Promise<string> {
    this.releaseChangedConnection();
    const targetId = stripExternalPrefix(browserId);
    const cdp = this.cdp;
    if (!cdp?.isOpen() || !this.targetSessions.has(targetId)) throw new Error("原浏览器标签已断开。");
    const { targetInfo } = await cdp.send<{ targetInfo: CdpTargetInfo }>("Target.getTargetInfo", { targetId }, undefined, signal);
    if (targetInfo.type !== "page" || targetInfo.targetId !== targetId) throw new Error("原标签已关闭。");
    if (activate) await cdp.send("Target.activateTarget", { targetId });
    return targetInfo.url;
  }

  public async captureLinkedPage(browserId: string, signal?: AbortSignal): Promise<ManagedBrowserSnapshot> {
    this.releaseChangedConnection();
    const sessionId = this.targetSessions.get(stripExternalPrefix(browserId));
    const cdp = this.cdp;
    if (!cdp?.isOpen() || !sessionId) throw new Error("原浏览器标签已断开。");
    return this.captureSession(cdp, sessionId, signal);
  }

  public async screenshot(browserId: string, signal?: AbortSignal): Promise<ManagedBrowserSnapshot> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    return this.captureSession(this.cdp!, sessionId, signal);
  }

  private async captureSession(cdp: CdpConnection, sessionId: string, signal?: AbortSignal): Promise<ManagedBrowserSnapshot> {
    const viewport = await this.readViewport(cdp, sessionId, signal);
    await this.evaluateValue(cdp, sessionId, buildCursorVisibilityScript(false), signal).catch(() => undefined);
    let shot: { data: string };
    try {
      shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 85 }, sessionId, signal);
    } finally {
      await this.evaluateValue(cdp, sessionId, buildCursorVisibilityScript(true), AbortSignal.timeout(1000)).catch(() => undefined);
    }
    return {
      data: shot.data,
      height: viewport.height,
      mimeType: "image/jpeg",
      width: viewport.width,
    };
  }

  public async navigate(browserId: string, rawUrl: string, signal?: AbortSignal, wait?: BrowserWaitContext): Promise<{ title: string; url: string }> {
    const url = normalizeExternalBrowserUrl(rawUrl);
    const sessionId = await this.requireTargetSession(browserId, signal);
    const cdp = this.cdp!;
    const targetId = stripExternalPrefix(browserId);
    const existing = wait && this.certificateWaits.find(wait.conversationId, url, targetId);
    if (existing && wait) await this.certificateWaits.wait(cdp, existing, wait, signal);
    else await this.navigateSession(cdp, sessionId, url, signal, wait, targetId);
    return await this.readSessionPageInfo(cdp, sessionId, signal);
  }

  public async historyStep(browserId: string, direction: "back" | "forward", signal?: AbortSignal): Promise<{ moved: boolean; url: string }> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const cdp = this.cdp!;
    const history = await cdp.send<{ currentIndex: number; entries: Array<{ id: number; url: string }> }>(
      "Page.getNavigationHistory",
      undefined,
      sessionId,
      signal,
    );
    const nextIdx = direction === "back" ? history.currentIndex - 1 : history.currentIndex + 1;
    const entry = history.entries[nextIdx];
    if (entry === undefined) {
      return { moved: false, url: history.entries[history.currentIndex]?.url ?? "" };
    }
    await cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id }, sessionId, signal);
    await sleep(180, signal);
    const info = await this.readSessionPageInfo(cdp, sessionId, signal);
    return { moved: true, url: info.url };
  }

  public async reload(browserId: string, signal?: AbortSignal): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    await this.cdp!.send("Page.reload", {}, sessionId, signal);
    await sleep(200, signal);
  }

  public async stopLoading(browserId: string, signal?: AbortSignal): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    await this.cdp!.send("Page.stopLoading", undefined, sessionId, signal);
  }

  public async click(
    browserId: string,
    input: { button: CdpMouseButton; clickCount: 1 | 2; elementId?: string | undefined; x?: number | undefined; y?: number | undefined },
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const point = await this.resolvePoint(sessionId, input.elementId, input.x, input.y, signal);
    await dispatchCdpMouseClick(this.cdp!, sessionId, point.x, point.y, input.button, input.clickCount, signal);
  }

  public async move(
    browserId: string,
    input: { elementId?: string | undefined; x?: number | undefined; y?: number | undefined },
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const point = await this.resolvePoint(sessionId, input.elementId, input.x, input.y, signal);
    await showCdpVirtualCursor(this.cdp!, sessionId, { kind: "move", ...point }, signal);
    await dispatchCdpMouseMove(this.cdp!, sessionId, point.x, point.y, undefined, signal);
  }

  public async mouseButton(
    browserId: string,
    kind: "mouseDown" | "mouseUp",
    button: CdpMouseButton,
    x: number,
    y: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const point = await this.checkedPoint(sessionId, { x, y }, signal);
    await dispatchCdpMouseButton(this.cdp!, sessionId, kind, button, point.x, point.y, signal);
  }

  public async drag(
    browserId: string,
    button: CdpMouseButton,
    pathPoints: ReadonlyArray<{ x: number; y: number }>,
    smooth?: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const validated = await Promise.all(pathPoints.map((pt) => this.checkedPoint(sessionId, pt, signal)));
    await dispatchCdpDrag(this.cdp!, sessionId, button, validated, smooth, signal);
  }

  public async fill(browserId: string, elementId: string, text: string, signal?: AbortSignal): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const point = await this.evaluateValue(this.cdp!, sessionId, browserElementActionScript(elementId, "fill", text), signal);
    const parsed = browserAutomationPointSchema.safeParse(point);
    if (parsed.success) {
      await showCdpVirtualCursor(this.cdp!, sessionId, { kind: "click", ...parsed.data }, signal);
    }
  }

  public async select(browserId: string, elementId: string, value: string, signal?: AbortSignal): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const point = await this.evaluateValue(this.cdp!, sessionId, browserElementActionScript(elementId, "select", value), signal);
    const parsed = browserAutomationPointSchema.safeParse(point);
    if (parsed.success) {
      await showCdpVirtualCursor(this.cdp!, sessionId, { kind: "click", ...parsed.data }, signal);
    }
  }

  public async typeText(browserId: string, text: string, signal?: AbortSignal): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    await dispatchCdpType(this.cdp!, sessionId, text, signal);
  }

  public async pressKey(
    browserId: string,
    key: string,
    modifiers: readonly CdpKeyModifier[],
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    await dispatchCdpKey(this.cdp!, sessionId, key, modifiers, signal);
  }

  public async scroll(
    browserId: string,
    input: { deltaX: number; deltaY: number; x?: number | undefined; y?: number | undefined },
    signal?: AbortSignal,
  ): Promise<void> {
    const sessionId = await this.requireTargetSession(browserId, signal);
    const size = await this.readViewport(this.cdp!, sessionId, signal);
    const point = await this.checkedPoint(
      sessionId,
      { x: input.x ?? Math.floor(size.width / 2), y: input.y ?? Math.floor(size.height / 2) },
      signal,
    );
    await dispatchCdpScroll(this.cdp!, sessionId, point.x, point.y, input.deltaX, input.deltaY, signal);
  }

  public async closeTab(browserId: string, signal?: AbortSignal): Promise<void> {
    const cdp = await this.ensureOpenConnection(signal);
    const targetId = stripExternalPrefix(browserId);
    const result = await cdp.send<{ success?: boolean }>("Target.closeTarget", { targetId }, undefined, signal);
    this.targetSessions.delete(targetId);
    if (result.success === false) {
      throw new ExternalBrowserError("EXTERNAL_BROWSER_TAB_NOT_FOUND", `找不到可关闭的外部浏览器标签页：${browserId}`);
    }
  }

  private async ensureOpenConnection(signal?: AbortSignal): Promise<CdpConnection> {
    this.releaseChangedConnection();
    if (this.cdp?.isOpen()) return this.cdp;
    const { cdp } = await this.ensureConnected(signal);
    return cdp;
  }

  private async ensureConnected(
    signal?: AbortSignal,
    preferredBrowser?: Exclude<LocalBrowserTarget, "custom">,
  ): Promise<{ cdp: CdpConnection; freshLaunch: boolean }> {
    if (signal?.aborted) throw new Error("浏览器操作已取消。");
    this.releaseChangedConnection();
    const config = this.deps.getConfig();
    if (this.cdp?.isOpen()) {
      await this.syncIgnoreCertificateErrors(this.cdp, config.ignoreCertificateErrors, signal);
      return { cdp: this.cdp, freshLaunch: false };
    }
    if (!this.pendingConnect) {
      const endpoint = config.connectionMode === "cdp_endpoint" ? { controller: new AbortController(), users: 0 } : null;
      this.pendingEndpoint = endpoint;
      const attempt = this.performConnect(config, preferredBrowser, endpoint?.controller.signal).finally(() => {
        if (this.pendingConnect === attempt) {
          this.pendingConnect = null;
          this.pendingEndpoint = null;
        }
      });
      this.pendingConnect = attempt;
    }
    const pending = this.pendingEndpoint;
    if (pending) pending.users++;
    try { return await raceWithSignal(this.pendingConnect, signal); }
    finally {
      if (pending && --pending.users === 0 && pending === this.pendingEndpoint && signal?.aborted) {
        pending.controller.abort();
        this.pendingEndpoint = null;
        this.pendingConnect = null;
      }
    }
  }

  private async performConnect(
    config: LocalBrowserCdpPluginConfig,
    preferredBrowser?: Exclude<LocalBrowserTarget, "custom">,
    signal?: AbortSignal,
  ): Promise<{ cdp: CdpConnection; freshLaunch: boolean }> {
    if (config.connectionMode === "cdp_endpoint") {
      let waitingForChrome = false;
      let reminder: ReturnType<typeof setTimeout> | undefined;
      try {
        const current = await runningChromeEndpoint(config, this.deps.discoveryDeps);
        signal?.throwIfAborted();
        if (current) {
          waitingForChrome = true;
          reminder = setTimeout(() => this.deps.onChromeApprovalPending?.(), 2000);
          const conn = await CdpConnection.connect(current, {
            createWebSocket: this.deps.cdpDeps?.createWebSocket,
            signal, timeoutMs: 90_000,
          });
          try {
            const version = await conn.send<{ product?: string }>("Browser.getVersion", undefined, undefined, signal, 90_000);
            signal?.throwIfAborted();
            if (!version.product?.startsWith("Chrome/")) throw new Error("连接目标不是 Google Chrome。");
            this.bindConnection(conn, "Google Chrome", config, true);
            return { cdp: conn, freshLaunch: false };
          } catch (error) {
            conn.close();
            throw error;
          }
        }
        const version = await fetchCdpVersion(config.cdpEndpointUrl, signal, this.deps.cdpDeps?.fetchImpl);
        const conn = await CdpConnection.connect(version.webSocketDebuggerUrl, {
          createWebSocket: this.deps.cdpDeps?.createWebSocket, signal,
        });
        if (signal?.aborted) { conn.close(); signal.throwIfAborted(); }
        this.bindConnection(conn, version.browser, config);
        await this.syncIgnoreCertificateErrors(conn, config.ignoreCertificateErrors);
        return { cdp: conn, freshLaunch: false };
      } catch (error) {
        const reason = error instanceof Error ? error.message.replace(/[。.!]+$/u, "") : "连接失败";
        const hint = waitingForChrome
          ? "尚未打开网页。请在 Chrome 窗口确认远程调试连接，若无弹窗，请检查 chrome://inspect/#remote-debugging 后重试。"
          : "请检查本机调试地址和浏览器的远程调试设置。不会另开窗口。";
        throw new ExternalBrowserError("EXTERNAL_BROWSER_CDP_UNREACHABLE", `无法连接到已打开的浏览器：${reason}。${hint}`);
      } finally {
        clearTimeout(reminder);
      }
    }

    if (await this.tryReattachExistingManaged(config, preferredBrowser)) {
      await this.syncIgnoreCertificateErrors(this.cdp!, config.ignoreCertificateErrors);
      return { cdp: this.cdp!, freshLaunch: false };
    }

    const browser = selectBrowserExecutable(config, preferredBrowser, this.deps.discoveryDeps);
    if (browser === null) {
      throw new ExternalBrowserError(
        "EXTERNAL_BROWSER_NOT_FOUND",
        "未在本机检测到可用的 Edge / Chrome / Brave 浏览器；如安装在自定义目录，请在「设置 -> 插件 -> 本机浏览器控制」填写路径，或直接改用内置侧边浏览器。",
      );
    }

    const profileDir = path.join(this.deps.profilesRootPath, browser.id);
    await mkdir(profileDir, { mode: 0o700, recursive: true });
    const portFile = path.join(profileDir, DEVTOOLS_ACTIVE_PORT_FILE);
    await rm(portFile, { force: true }).catch(() => undefined);

    const launchArgs = [
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...(config.ignoreCertificateErrors ? ["--ignore-certificate-errors"] : []),
      ...(this.deps.headless ? ["--headless=new", "--disable-gpu"] : []),
      "about:blank",
    ];
    const spawnImpl = this.deps.spawnProcess ?? spawn;
    const child = spawnImpl(browser.executablePath, launchArgs, {
      detached: true,
      stdio: "ignore",
      windowsHide: Boolean(this.deps.headless),
    });
    this.launchedChild = child;
    this.activeProfileDir = profileDir;
    child.unref();

    const launchState: { spawnError: Error | null } = { spawnError: null };
    child.once("error", (err) => {
      launchState.spawnError = err;
    });

    const deadline = Date.now() + 12_000;
    let wsUrl: string | null = null;
    while (Date.now() < deadline) {
      if (launchState.spawnError !== null) {
        throw new ExternalBrowserError(
          "EXTERNAL_BROWSER_LAUNCH_FAILED",
          `启动 ${browser.name} 失败：${launchState.spawnError.message}`,
        );
      }
      try {
        const rawPort = await readFile(portFile, "utf8");
        wsUrl = parseDevToolsActivePort(rawPort);
        if (wsUrl !== null) break;
      } catch {
        // Browser is still initializing its DevToolsActivePort file.
      }
      await sleep(100);
    }
    if (wsUrl === null) {
      throw new ExternalBrowserError(
        "EXTERNAL_BROWSER_LAUNCH_FAILED",
        `已拉起 ${browser.name}，但等待 CDP 调试通道就绪超时。`,
      );
    }

    const conn = await CdpConnection.connect(wsUrl, {
      createWebSocket: this.deps.cdpDeps?.createWebSocket,
    });
    this.bindConnection(conn, browser.name, config);
    await this.syncIgnoreCertificateErrors(conn, config.ignoreCertificateErrors);
    return { cdp: conn, freshLaunch: true };
  }

  private async tryReattachExistingManaged(
    config: LocalBrowserCdpPluginConfig,
    preferredBrowser?: Exclude<LocalBrowserTarget, "custom">,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const browser = selectBrowserExecutable(config, preferredBrowser, this.deps.discoveryDeps);
    if (browser === null) return false;
    const portFile = path.join(this.deps.profilesRootPath, browser.id, DEVTOOLS_ACTIVE_PORT_FILE);
    let wsUrl: string | null;
    try {
      wsUrl = parseDevToolsActivePort(await readFile(portFile, "utf8"));
    } catch {
      return false;
    }
    if (wsUrl === null) return false;
    try {
      const conn = await CdpConnection.connect(wsUrl, {
        createWebSocket: this.deps.cdpDeps?.createWebSocket,
        signal,
        timeoutMs: 1_500,
      });
      this.bindConnection(conn, browser.name, config);
      this.activeProfileDir = path.join(this.deps.profilesRootPath, browser.id);
      return true;
    } catch {
      return false;
    }
  }

  private bindConnection(conn: CdpConnection, browserName: string, config: LocalBrowserCdpPluginConfig, userChrome = false): void {
    this.certificateWaits.clear();
    this.cdp = conn;
    this.connectionConfig = { ...config };
    this.isUserChrome = userChrome;
    this.activeBrowserName = browserName;
    this.appliedIgnoreCertErrors = null;
    this.targetSessions.clear();
    conn.onEvent((event) => {
      if (event.method === "Target.detachedFromTarget" && typeof event.params?.sessionId === "string") {
        this.certificateWaits.clear(event.params.sessionId);
        for (const [tid, sid] of this.targetSessions.entries()) {
          if (sid === event.params.sessionId) this.targetSessions.delete(tid);
        }
      }
    });
    conn.onClose(() => {
      if (this.cdp === conn) {
        this.certificateWaits.clear();
        this.connectionConfig = null;
        this.isUserChrome = false;
        this.activeBrowserName = null;
        this.cdp = null;
        this.pendingAttaches.clear();
        this.targetSessions.clear();
        this.appliedIgnoreCertErrors = null;
      }
    });
  }

  private async syncIgnoreCertificateErrors(cdp: CdpConnection, ignore: boolean, signal?: AbortSignal): Promise<void> {
    if (this.isUserChrome || this.appliedIgnoreCertErrors === ignore) return;
    await cdp.send("Security.setIgnoreCertificateErrors", { ignore }, undefined, signal).catch(() => undefined);
    this.appliedIgnoreCertErrors = ignore;
  }

  private async getPageTargets(cdp: CdpConnection, signal?: AbortSignal): Promise<CdpTargetInfo[]> {
    const res = await cdp.send<{ targetInfos?: CdpTargetInfo[] }>("Target.getTargets", undefined, undefined, signal);
    return (res.targetInfos ?? []).filter(
      (target) =>
        target.type === "page"
        && !/^(?:devtools|chrome-extension|extension):/iu.test(target.url),
    );
  }

  private async ensureTargetSession(targetId: string, signal?: AbortSignal): Promise<string> {
    const cdp = await this.ensureOpenConnection(signal);
    const existing = this.targetSessions.get(targetId);
    if (existing !== undefined) return existing;
    const inFlight = this.pendingAttaches.get(targetId);
    if (inFlight !== undefined) {
      return await raceWithSignal(inFlight, signal);
    }
    const attachPromise = (async (): Promise<string> => {
      let sessionId: string;
      try {
        const attached = await cdp.send<{ sessionId: string }>(
          "Target.attachToTarget",
          { flatten: true, targetId },
        );
        sessionId = attached.sessionId;
      } catch {
        throw new ExternalBrowserError("EXTERNAL_BROWSER_TAB_NOT_FOUND", `找不到目标外部浏览器标签页：${toExternalBrowserId(targetId)}`);
      }
      if (this.cdp !== cdp) {
        throw new Error("浏览器连接已断开。");
      }
      this.targetSessions.set(targetId, sessionId);
      await cdp.send("Page.enable", undefined, sessionId).catch(() => undefined);
      if (!this.isUserChrome) {
        const ignore = this.deps.getConfig().ignoreCertificateErrors;
        await cdp.send("Security.setIgnoreCertificateErrors", { ignore }, sessionId).catch(() => undefined);
      }
      return sessionId;
    })().finally(() => {
      if (this.pendingAttaches.get(targetId) === attachPromise) {
        this.pendingAttaches.delete(targetId);
      }
    });
    this.pendingAttaches.set(targetId, attachPromise);
    return await raceWithSignal(attachPromise, signal);
  }

  private requireTargetSession(browserId: string, signal?: AbortSignal): Promise<string> {
    return this.ensureTargetSession(stripExternalPrefix(browserId), signal);
  }

  private async navigateSession(cdp: CdpConnection, sessionId: string, url: string, signal: AbortSignal | undefined,
    wait: BrowserWaitContext | undefined, targetId: string): Promise<void> {
    this.certificateWaits.clear(sessionId);
    let loaded = false;
    const unsubscribe = cdp.onEvent((event) => {
      if (event.sessionId === sessionId && (event.method === "Page.loadEventFired" || event.method === "Page.frameStoppedLoading")) {
        loaded = true;
      }
    });
    try {
      const site = new URL(url);
      const interactive = site.protocol === "https:" && wait;
      const notice = interactive ? setTimeout(() => interactive.update(site.host, "loading"), 8000) : undefined;
      const result = await cdp.send<{ errorText?: string; loaderId?: string }>(
        "Page.navigate", { url }, sessionId, signal, interactive ? 180_000 : undefined,
      ).finally(() => {
        clearTimeout(notice);
        if (interactive) interactive.update(site.host, "done");
      });
      const code = result.errorText?.match(/^net::(ERR_CERT_[A-Z_]+)$/u)?.[1];
      if (code && interactive) {
        const page = this.certificateWaits.remember({
          sessionId, targetId, url, code, loaderId: result.loaderId, conversationId: interactive.conversationId,
        });
        await this.certificateWaits.wait(cdp, page, interactive, signal);
        return;
      }
      if (typeof result.errorText === "string" && result.errorText.length > 0 && result.errorText !== "net::ERR_ABORTED") {
        if (/^net::ERR_[A-Z0-9_]+$/u.test(result.errorText)) throw new Error(result.errorText);
        throw new Error("外部浏览器导航失败，请检查网站连接。");
      }
      const deadline = Date.now() + 6_000;
      while (!loaded && Date.now() < deadline) {
        await sleep(50, signal);
      }
      await sleep(100, signal);
    } finally {
      unsubscribe();
    }
  }

  private async evaluateValue(cdp: CdpConnection, sessionId: string, expression: string, signal?: AbortSignal): Promise<unknown> {
    const res = await cdp.send<{
      exceptionDetails?: { exception?: { description?: string }; text?: string };
      result?: { value?: unknown };
    }>("Runtime.evaluate", { expression, returnByValue: true }, sessionId, signal);
    if (res.exceptionDetails !== undefined) {
      const msg = res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "页面脚本执行失败。";
      throw new Error(msg.replace(/^Error:\s*/u, "").split("\n")[0] ?? "页面脚本执行失败。");
    }
    return res.result?.value;
  }

  private async readSessionPageInfo(cdp: CdpConnection, sessionId: string, signal?: AbortSignal): Promise<{ title: string; url: string }> {
    const value = await this.evaluateValue(
      cdp,
      sessionId,
      "({ title: String(document.title || ''), url: String(location.href || '') })",
      signal,
    );
    if (value !== null && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return {
        title: typeof record.title === "string" ? record.title : "",
        url: typeof record.url === "string" ? record.url : "",
      };
    }
    return { title: "", url: "" };
  }

  private async readViewport(cdp: CdpConnection, sessionId: string, signal?: AbortSignal): Promise<{ height: number; width: number }> {
    const raw = await this.evaluateValue(
      cdp,
      sessionId,
      "({ height: Math.max(1, window.innerHeight || document.documentElement.clientHeight || 800), width: Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280) })",
      signal,
    );
    return browserAutomationViewportSchema.parse(raw);
  }

  private async checkedPoint(
    sessionId: string,
    point: { x: number; y: number },
    signal?: AbortSignal,
  ): Promise<{ x: number; y: number }> {
    const parsed = browserAutomationPointSchema.parse(point);
    const size = await this.readViewport(this.cdp!, sessionId, signal);
    if (parsed.x >= size.width || parsed.y >= size.height) {
      throw new Error(`Browser coordinate (${parsed.x}, ${parsed.y}) is outside the ${size.width}x${size.height} viewport.`);
    }
    return parsed;
  }

  private async resolvePoint(
    sessionId: string,
    elementId?: string,
    x?: number,
    y?: number,
    signal?: AbortSignal,
  ): Promise<{ x: number; y: number }> {
    if (elementId !== undefined) {
      const raw = await this.evaluateValue(this.cdp!, sessionId, browserElementPointScript(elementId), signal);
      return browserAutomationPointSchema.parse(raw);
    }
    return this.checkedPoint(sessionId, { x: x ?? -1, y: y ?? -1 }, signal);
  }
}
