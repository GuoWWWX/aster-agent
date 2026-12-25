import { randomUUID } from "node:crypto";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  session as electronSession,
  shell,
  WebContentsView,
  type MenuItemConstructorOptions,
} from "electron";
import {
  managedBrowserEventSchema,
  managedBrowserSessionSchema,
  managedBrowserSnapshotSchema,
  type BrowserConfiguration,
  type BrowserPasswordReference,
  type BrowserSavedPassword,
  type ManagedBrowserBoundsInput,
  type ManagedBrowserCommandInput,
  type ManagedBrowserEvent,
  type ManagedBrowserNavigateInput,
  type ManagedBrowserOpenInput,
  type ManagedBrowserReferenceInput,
  type ManagedBrowserSession,
  type ManagedBrowserSnapshot,
} from "@agent/protocol";
import { BrowserConfigurationStore } from "../../settings/browser-configuration-store.js";
import { BrowserPasswordStore } from "../../settings/browser-password-store.js";
import {
  buildManagedBrowserMenuHtml,
  MANAGED_BROWSER_MENU_ACTION_SIGNAL,
  managedBrowserMenuSize,
  parseManagedBrowserMenuAction,
  type ManagedBrowserMenuAction,
  type ManagedBrowserMenuSurface,
} from "../managed-browser-menu.js";
import {
  externalBrowserAddress,
  isCancelledBrowserAction,
  MANAGED_BROWSER_PARTITION,
  managedBrowserObservationSchema,
  resolveManagedBrowserAddress,
  RIGHT_SIDEBAR_HIDE_BREAKPOINT_WIDTH,
  RIGHT_SIDEBAR_MAIN_RESERVED_WIDTH,
  RIGHT_SIDEBAR_MIN_WIDTH,
  TITLEBAR_HEIGHT,
  type ActiveBrowserSession,
  type BackgroundBrowserOptions,
  type BrowserEventListener,
  type BrowserFindResult,
  type BrowserMenuCommandInput,
  type BrowserMenuOverlay,
  type BrowserPageFactory,
  type ManagedBrowserInteraction,
  type ManagedBrowserObservation,
  type ManagedBrowserPage,
} from "./contracts.js";
import { createBrowserGuest } from "./guest-host.js";
import { followBrowserDivider } from "./native-divider.js";
import { createElectronBrowserPage } from "./electron-browser-page.js";

export class ManagedBrowserController {
  private browserMenuOverlay: BrowserMenuOverlay | undefined;
  private colorScheme: "light" | "dark" = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  private readonly listeners = new Set<BrowserEventListener>();
  private readonly sessions = new Map<string, ActiveBrowserSession>();
  private divider: (ReturnType<typeof followBrowserDivider> & { sessionId: string }) | undefined;

  public constructor(
    private readonly getMainWindow: () => BrowserWindow | undefined,
    private readonly browserConfiguration: Pick<BrowserConfigurationStore, "getConfiguration">,
    private readonly createPage: BrowserPageFactory = createElectronBrowserPage,
    private readonly passwords?: BrowserPasswordStore,
  ) {}

  /** Foreground views belong to one renderer document, unlike background Agent pages. */
  public attachRenderer(window: BrowserWindow, onError: (error: unknown) => void): () => void {
    const contents = window.webContents;
    const release = (): void => {
      this.stopDivider();
      for (const [sessionId, session] of this.sessions) {
        if (session.background) continue;
        try { this.close({ sessionId }); } catch (error) { onError(error); }
      }
    };
    const navigate = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
      if (event.isMainFrame && !event.isSameDocument) release();
    };
    const syncVisibleBoundsOnWindowResize = (): void => {
      this.stopDivider();
      if (window.isDestroyed()) return;
      const [contentWidth = 1, contentHeight = 1] = window.getContentSize();
      for (const session of this.sessions.values()) {
        if (!session.visible || session.layoutAnchor === null) continue;
        if (contentWidth <= RIGHT_SIDEBAR_HIDE_BREAKPOINT_WIDTH) {
          session.page.setVisible(false);
          continue;
        }
        const anchor = session.layoutAnchor;
        const maxWidth = Math.max(RIGHT_SIDEBAR_MIN_WIDTH, contentWidth - RIGHT_SIDEBAR_MAIN_RESERVED_WIDTH);
        const width = Math.max(1, Math.min(anchor.width, maxWidth, contentWidth));
        const x = Math.max(0, Math.min(contentWidth - width, contentWidth - anchor.rightInset - width));
        const y = Math.min(Math.max(TITLEBAR_HEIGHT, anchor.top), Math.max(TITLEBAR_HEIGHT, contentHeight - 1));
        const height = Math.max(1, contentHeight - anchor.bottomInset - y);
        const nextBounds = { height, width, x, y };
        if (
          session.bounds === null
          || session.bounds.x !== x
          || session.bounds.y !== y
          || session.bounds.width !== width
          || session.bounds.height !== height
        ) {
          session.page.setBounds(nextBounds);
          session.bounds = nextBounds;
        }
        session.page.setVisible(true);
      }
    };
    contents.on("did-start-navigation", navigate);
    contents.on("render-process-gone", release);
    if (typeof window.on === "function") window.on("resize", syncVisibleBoundsOnWindowResize);
    return () => {
      this.stopDivider();
      contents.removeListener("did-start-navigation", navigate);
      contents.removeListener("render-process-gone", release);
      if (typeof window.removeListener === "function") window.removeListener("resize", syncVisibleBoundsOnWindowResize);
    };
  }

  public async open(
    input: ManagedBrowserOpenInput,
    options: BackgroundBrowserOptions & { onClose?: () => void } = {},
  ): Promise<ManagedBrowserSession> {
    options.signal?.throwIfAborted();
    const window = this.requireWindow();
    const sessionId = randomUUID();
    const pending = options.background === undefined
      ? createBrowserGuest(window.webContents, sessionId, options.isolated === true, options.signal) : undefined;
    const guest = pending ? await pending : undefined;
    const page = this.createPage(window, {
      onFind: () => this.showFindForSession(sessionId),
      onGlobalSearch: () => {
        if (this.sessions.has(sessionId)) this.emit({ sessionId, type: "openGlobalSearch" });
      },
      onQuoteSelection: ({ pageTitle, pageUrl, text }) => {
        const trimmed = text.trim();
        if (!this.sessions.has(sessionId) || trimmed.length === 0) return;
        this.emit({
          pageTitle: pageTitle.trim().slice(0, 300),
          pageUrl: pageUrl.trim().slice(0, 2_048),
          sessionId,
          text: trimmed.slice(0, 20_000),
          type: "quoteSelection",
        });
      },
    }, options.isolated || options.background !== undefined ? undefined : this.passwords, options.isolated, options.background, guest);
    const configuration = this.browserConfiguration.getConfiguration();
    page.setAskForDownloadLocation(configuration.askForDownloadLocation);
    page.setDownloadDirectory(configuration.downloadDirectory);
    page.setSavePasswords(options.background === undefined && configuration.savePasswords);
    if (options.background !== undefined) page.setBounds({ x: 0, y: 0, ...options.background });
    const disposeState = page.onStateChanged(() => this.emitState(sessionId));
    const disposeError = page.onError((message) => {
      this.emit({ message, sessionId, type: "error" });
    });
    const disposeFindResult = page.onFindResult((result) => this.updateFindResult(sessionId, result));
    const onAbort = (): void => this.close({ sessionId });
    this.sessions.set(sessionId, {
      conversationId: input.conversationId ?? null,
      ...(options.onClose === undefined ? {} : { onClose: options.onClose }),
      background: options.background !== undefined,
      embedded: guest !== undefined,
      disposeAbort: () => options.signal?.removeEventListener("abort", onAbort),
      bounds: null,
      layoutAnchor: null,
      visible: false,
      disposeError,
      disposeFindResult,
      disposeState,
      page,
    });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    guest?.contents.once("destroyed", onAbort);
    try {
      options.signal?.throwIfAborted();
      await page.showStartPage();
      await page.setColorScheme(this.colorScheme);
      if (input.url !== undefined) {
        await page.load(resolveManagedBrowserAddress(input.url, configuration.searchEngine));
      }
      page.setAskForDownloadLocation(configuration.askForDownloadLocation);
      page.setZoomPercent(options.background === undefined ? configuration.defaultZoomPercent : 100);
      options.signal?.throwIfAborted();
      return this.sessionState(sessionId);
    } catch (error) {
      this.close({ sessionId });
      throw error;
    }
  }

  public async navigate(input: ManagedBrowserNavigateInput): Promise<void> {
    const { searchEngine } = this.browserConfiguration.getConfiguration();
    await this.requireSession(input.sessionId).page.load(
      resolveManagedBrowserAddress(input.url, searchEngine),
    );
  }

  public async command(input: ManagedBrowserCommandInput): Promise<void> {
    const page = this.requireSession(input.sessionId).page;
    switch (input.command) {
      case "back":
        page.back();
        return;
      case "returnToSafety":
        if (page.getState().navigationError) {
          if (page.getState().canGoBack) page.back();
          else await page.showStartPage();
        }
        return;
      case "confirmCertificate":
        await page.confirmCertificate?.();
        return;
      case "clearBrowsingData":
        await page.clearBrowsingData();
        return;
      case "forward":
        page.forward();
        return;
      case "openDevTools":
        page.openDevTools();
        return;
      case "openExternal": {
        const rawUrl = page.getState().url.trim();
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          throw new Error("当前页面不支持在本地默认浏览器中打开。");
        }
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username.length > 0 || parsed.password.length > 0) {
          throw new Error("当前页面不支持在本地默认浏览器中打开。");
        }
        await shell.openExternal(externalBrowserAddress(parsed));
        return;
      }
      case "print":
        await page.print();
        return;
      case "reload":
        await page.reload();
        return;
      case "resetZoom":
        page.setZoomPercent(100);
        return;
      case "showMenu":
        this.showMenu(input);
        return;
      case "showDownloads":
        this.showDownloads(input);
        return;
      case "showFind":
        this.showBrowserMenuOverlay(input, "find");
        return;
      case "setColorScheme":
        this.colorScheme = input.colorScheme;
        nativeTheme.themeSource = input.colorScheme;
        await page.setColorScheme(input.colorScheme);
        if (this.browserMenuOverlay?.sessionId === input.sessionId) {
          this.renderBrowserMenuOverlayInBackground(this.browserMenuOverlay);
        }
        return;
      case "showWorkspaceAddMenu":
        this.showWorkspaceAddMenu(input);
        return;
      case "showWorkspaceTabMenu":
        this.showWorkspaceTabMenu(input);
        return;
      case "stop":
        page.stop();
        return;
      case "zoomIn":
        page.zoomIn();
        return;
      case "zoomOut":
        page.zoomOut();
    }
  }

  private interactivePage(sessionId: string): ManagedBrowserPage {
    const page = this.requireSession(sessionId).page;
    const error = page.getState().navigationError;
    if (error) throw new Error(`net::${error.code}`);
    return page;
  }

  public async capture(input: ManagedBrowserReferenceInput): Promise<ManagedBrowserSnapshot> {
    return managedBrowserSnapshotSchema.parse(
      await this.interactivePage(input.sessionId).capture(),
    );
  }

  public back(input: ManagedBrowserReferenceInput): void {
    this.requireSession(input.sessionId).page.back();
  }

  public forward(input: ManagedBrowserReferenceInput): void {
    this.requireSession(input.sessionId).page.forward();
  }

  public getSession(input: ManagedBrowserReferenceInput): ManagedBrowserSession {
    return this.sessionState(input.sessionId);
  }

  public async reload(input: ManagedBrowserReferenceInput): Promise<void> {
    await this.requireSession(input.sessionId).page.reload();
  }

  public stop(input: ManagedBrowserReferenceInput): void {
    this.requireSession(input.sessionId).page.stop();
  }

  public async observe(input: ManagedBrowserReferenceInput): Promise<ManagedBrowserObservation> {
    const page = this.interactivePage(input.sessionId);
    if (page.observe === undefined) throw new Error("The managed browser automation surface is unavailable.");
    return managedBrowserObservationSchema.parse(await page.observe());
  }

  public async interact(input: ManagedBrowserInteraction & ManagedBrowserReferenceInput): Promise<void> {
    const page = this.interactivePage(input.sessionId);
    if (page.interact === undefined) throw new Error("The managed browser automation surface is unavailable.");
    this.emit({ type: "agentInteraction", sessionId: input.sessionId });
    await page.interact(input);
  }

  private stopDivider(): void {
    this.divider?.stop();
    this.divider = undefined;
  }

  public setBounds(input: ManagedBrowserBoundsInput): void {
    const window = this.requireWindow();
    const session = this.sessions.get(input.sessionId);
    if (session === undefined) return;
    if (session.embedded) return;
    const page = session.page;
    const hide = !input.visible || input.width === 0 || input.height === 0;
    if (this.divider?.sessionId === input.sessionId) {
      // A late host layout must never move the native page back to an older pointer position.
      if (hide || input.divider !== "move") this.stopDivider();
      else if (this.divider.hasNativeInput()) return;
    }
    if (hide) {
      session.visible = false;
      page.setVisible(false);
      return;
    }
    const [contentWidth = 1, contentHeight = 1] = window.getContentSize();
    const x = Math.min(input.x, Math.max(0, contentWidth - 1));
    const y = Math.min(Math.max(TITLEBAR_HEIGHT, input.y), Math.max(TITLEBAR_HEIGHT, contentHeight - 1));
    const bounds = {
      height: Math.max(1, Math.min(input.height, contentHeight - y)),
      width: Math.max(1, Math.min(input.width, contentWidth - x)),
      x,
      y,
    };
    page.setBounds(bounds);
    session.bounds = bounds;
    session.visible = true;
    session.layoutAnchor = {
      bottomInset: Math.max(0, contentHeight - (bounds.y + bounds.height)),
      rightInset: Math.max(0, contentWidth - (bounds.x + bounds.width)),
      top: bounds.y,
      width: bounds.width,
    };
    page.setVisible(true);
    if (input.divider && input.divider !== "move" && window.webContents.getZoomFactor() === 1) {
      this.stopDivider();
      const follow = followBrowserDivider(window, bounds, input.divider, (next) => {
        page.setBounds(next);
        session.bounds = next;
        if (session.layoutAnchor) session.layoutAnchor.width = next.width;
      });
      this.divider = { sessionId: input.sessionId, ...follow };
    }
  }

  public close(input: ManagedBrowserReferenceInput): void {
    if (this.divider?.sessionId === input.sessionId) this.stopDivider();
    const session = this.sessions.get(input.sessionId);
    if (session === undefined) return;
    if (this.browserMenuOverlay?.sessionId === input.sessionId) this.closeBrowserMenuOverlay();
    this.sessions.delete(input.sessionId);
    session.disposeAbort();
    session.disposeError();
    session.disposeFindResult();
    session.disposeState();
    try { session.page.close(); } finally { session.onClose?.(); }
  }

  public listForConversation(conversationId: string): ManagedBrowserSession[] {
    return [...this.sessions.entries()].flatMap(([id, session]) =>
      session.conversationId === conversationId ? [this.sessionState(id)] : [],
    );
  }

  public onEvent(listener: BrowserEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public dispose(): void {
    const errors: unknown[] = [];
    try { this.closeBrowserMenuOverlay(); } catch (error) { errors.push(error); }
    this.listeners.clear();
    for (const sessionId of [...this.sessions.keys()]) {
      try { this.close({ sessionId }); } catch (error) { errors.push(error); }
    }
    if (errors.length > 0) throw new AggregateError(errors, "Managed browser cleanup failed.");
  }

  private emitState(sessionId: string): void {
    if (!this.sessions.has(sessionId)) return;
    this.emit({ session: this.sessionState(sessionId), type: "state" });
  }

  public async clearBrowsingData(): Promise<void> {
    this.passwords?.clear();
    // The persistent browser profile still exists when only isolated previews or Agent pages are open.
    await electronSession.fromPartition(MANAGED_BROWSER_PARTITION).clearData();
    for (const session of this.sessions.values()) await session.page.clearBrowsingData();
  }

  public getSavedPasswords(): BrowserSavedPassword[] {
    return this.passwords?.list() ?? [];
  }

  public revealPassword(input: BrowserPasswordReference): string | null {
    return this.passwords?.get(input.origin)?.password ?? null;
  }

  public applyConfiguration(configuration: BrowserConfiguration): void {
    for (const session of this.sessions.values()) {
      session.page.setAskForDownloadLocation(configuration.askForDownloadLocation);
      session.page.setDownloadDirectory(configuration.downloadDirectory);
      session.page.setSavePasswords(configuration.savePasswords);
    }
  }

  private showMenu(input: BrowserMenuCommandInput): void {
    this.showBrowserMenuOverlay(input, "menu");
  }

  private showDownloads(input: BrowserMenuCommandInput): void {
    this.showBrowserMenuOverlay(input, "downloads");
  }

  private showFindForSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return;
    if (session.embedded) {
      this.emit({ sessionId, type: "requestFind" });
      return;
    }
    const bounds = session.bounds;
    this.showBrowserMenuOverlay({
      command: "showFind",
      sessionId,
      x: bounds === null ? 420 : bounds.x + bounds.width,
      y: bounds === null ? TITLEBAR_HEIGHT : bounds.y,
    }, "find");
  }

  private updateFindResult(sessionId: string, result: BrowserFindResult): void {
    const overlay = this.browserMenuOverlay;
    if (overlay?.sessionId !== sessionId || overlay.kind !== "find") return;
    overlay.activeMatchOrdinal = result.activeMatchOrdinal;
    overlay.matches = result.matches;
    if (overlay.view.webContents.isDestroyed()) return;
    void overlay.view.webContents.executeJavaScript(
      `window.updateFindResult?.(${JSON.stringify(result.activeMatchOrdinal)}, ${JSON.stringify(result.matches)});`,
      true,
    ).catch(() => undefined);
  }

  private showBrowserMenuOverlay(
    input: BrowserMenuCommandInput,
    kind: BrowserMenuOverlay["kind"],
  ): void {
    const window = this.requireWindow();
    this.requireSession(input.sessionId);
    this.closeBrowserMenuOverlay();
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    window.contentView.addChildView(view);
    const overlay: BrowserMenuOverlay = {
      activeMatchOrdinal: 0,
      anchorX: input.x,
      anchorY: input.y,
      kind,
      matches: 0,
      query: "",
      renderVersion: 0,
      sessionId: input.sessionId,
      view,
    };
    this.browserMenuOverlay = overlay;
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event, url) => {
      const action = parseManagedBrowserMenuAction(url);
      event.preventDefault();
      if (action !== null) this.handleBrowserMenuAction(overlay, action);
    });
    view.webContents.on("console-message", (details) => {
      const signal = `${MANAGED_BROWSER_MENU_ACTION_SIGNAL}:`;
      if (!details.sourceId.startsWith("data:text/html") || !details.message.startsWith(signal)) return;
      const action = parseManagedBrowserMenuAction(details.message.slice(signal.length));
      if (action !== null) this.handleBrowserMenuAction(overlay, action);
    });
    view.webContents.once("did-finish-load", () => {
      if (this.browserMenuOverlay !== overlay || view.webContents.isDestroyed()) return;
      view.setVisible(true);
      view.webContents.focus();
      view.webContents.once("blur", () => {
        if (this.browserMenuOverlay === overlay) this.closeBrowserMenuOverlay();
      });
    });
    this.renderBrowserMenuOverlayInBackground(overlay);
  }

  private handleBrowserMenuAction(
    overlay: BrowserMenuOverlay,
    input: ManagedBrowserMenuAction,
  ): void {
    if (this.browserMenuOverlay !== overlay) return;
    const window = this.requireWindow();
    const page = this.requireSession(overlay.sessionId).page;
    switch (input.action) {
      case "back":
        this.closeBrowserMenuOverlay();
        return;
      case "find":
        overlay.kind = "find";
        this.renderBrowserMenuOverlayInBackground(overlay);
        return;
      case "findQuery":
        overlay.query = input.query?.slice(0, 500) ?? "";
        overlay.activeMatchOrdinal = 0;
        overlay.matches = 0;
        this.updateFindResult(overlay.sessionId, { activeMatchOrdinal: 0, matches: 0 });
        if (overlay.query.length > 0) page.findInPage(overlay.query, { findNext: false, forward: true });
        else page.stopFindInPage();
        return;
      case "findNext":
      case "findPrevious":
        if (overlay.query.length > 0) {
          page.findInPage(overlay.query, {
            findNext: true,
            forward: input.action === "findNext",
          });
        }
        return;
      case "globalSearch":
        this.closeBrowserMenuOverlay();
        this.emit({ sessionId: overlay.sessionId, type: "openGlobalSearch" });
        return;
      case "print":
        this.closeBrowserMenuOverlay();
        this.runMenuAction(overlay.sessionId, () => page.print(), "打印失败。");
        return;
      case "zoomOut":
        page.zoomOut();
        this.renderBrowserMenuOverlayInBackground(overlay);
        return;
      case "zoomReset":
        page.setZoomPercent(100);
        this.renderBrowserMenuOverlayInBackground(overlay);
        return;
      case "zoomIn":
        page.zoomIn();
        this.renderBrowserMenuOverlayInBackground(overlay);
        return;
      case "deviceToolbar":
        this.closeBrowserMenuOverlay();
        page.toggleDeviceToolbar();
        return;
      case "screenshot":
        this.closeBrowserMenuOverlay();
        this.runMenuAction(overlay.sessionId, () => page.saveScreenshot(), "截图保存失败。");
        return;
      case "passwordSettings":
      case "openSettings":
        this.closeBrowserMenuOverlay();
        this.emit({ sessionId: overlay.sessionId, type: "openSettings" });
        return;
      case "downloads":
        overlay.kind = "downloads";
        void this.renderBrowserMenuOverlay(overlay);
        return;
      case "history":
        overlay.kind = "history";
        void this.renderBrowserMenuOverlay(overlay);
        return;
      case "clearBrowsingData":
        this.closeBrowserMenuOverlay();
        this.runMenuAction(
          overlay.sessionId,
          () => this.confirmAndClearBrowsingData(window, page),
          "清除浏览数据失败。",
        );
        return;
      case "openDownloadsFolder":
        this.closeBrowserMenuOverlay();
        this.openDownloadedFile(overlay.sessionId, app.getPath("downloads"));
        return;
      case "openDownload": {
        const download = page.getDownloads()[input.index ?? -1];
        if (download === undefined || download.state !== "completed") return;
        this.closeBrowserMenuOverlay();
        this.openDownloadedFile(overlay.sessionId, download.savePath);
        return;
      }
      case "navigateHistory": {
        const entry = page.getHistory()[input.index ?? -1];
        if (entry === undefined) return;
        this.closeBrowserMenuOverlay();
        this.runMenuAction(overlay.sessionId, () => page.load(entry.url), "历史页面打开失败。");
      }
    }
  }

  private renderBrowserMenuOverlayInBackground(overlay: BrowserMenuOverlay): void {
    void this.renderBrowserMenuOverlay(overlay).catch(() => {
      if (this.browserMenuOverlay !== overlay) return;
      const { sessionId } = overlay;
      this.closeBrowserMenuOverlay();
      this.emit({
        message: "浏览器菜单暂时无法显示，请重试。",
        sessionId,
        type: "error",
      });
    });
  }

  private async renderBrowserMenuOverlay(overlay: BrowserMenuOverlay): Promise<void> {
    if (this.browserMenuOverlay !== overlay || overlay.view.webContents.isDestroyed()) return;
    const renderVersion = ++overlay.renderVersion;
    const window = this.requireWindow();
    const page = this.requireSession(overlay.sessionId).page;
    const state = page.getState();
    const surface: ManagedBrowserMenuSurface = overlay.kind === "menu"
      ? { canFind: state.url.length > 0, kind: "menu", zoomPercent: state.zoomPercent }
      : overlay.kind === "downloads"
        ? { downloads: page.getDownloads(), kind: "downloads" }
        : overlay.kind === "history"
          ? { entries: page.getHistory(), kind: "history" }
          : {
              activeMatchOrdinal: overlay.activeMatchOrdinal,
              kind: "find",
              matches: overlay.matches,
              query: overlay.query,
            };
    const requestedSize = managedBrowserMenuSize(surface);
    const [contentWidth = 0, contentHeight = 0] = window.getContentSize();
    const width = Math.min(requestedSize.width, Math.max(1, contentWidth));
    const height = Math.min(requestedSize.height, Math.max(1, contentHeight - TITLEBAR_HEIGHT));
    const x = Math.min(Math.max(0, overlay.anchorX - width), Math.max(0, contentWidth - width));
    const y = Math.min(
      Math.max(TITLEBAR_HEIGHT, overlay.anchorY + 4),
      Math.max(TITLEBAR_HEIGHT, contentHeight - height),
    );
    overlay.view.setBounds({ height, width, x, y });
    const html = buildManagedBrowserMenuHtml(surface, this.colorScheme);
    try {
      await overlay.view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    } catch (error) {
      if (this.browserMenuOverlay !== overlay
        || overlay.view.webContents.isDestroyed()
        || overlay.renderVersion !== renderVersion) return;
      throw error;
    }
  }

  private closeBrowserMenuOverlay(): void {
    const overlay = this.browserMenuOverlay;
    if (overlay === undefined) return;
    this.browserMenuOverlay = undefined;
    if (overlay.kind === "find") this.sessions.get(overlay.sessionId)?.page.stopFindInPage();
    const window = this.getMainWindow();
    if (window !== undefined && !window.isDestroyed()) window.contentView.removeChildView(overlay.view);
    if (!overlay.view.webContents.isDestroyed()) overlay.view.webContents.close();
  }

  private openDownloadedFile(sessionId: string, targetPath: string): void {
    void shell.openPath(targetPath).then((message) => {
      if (message.length > 0) throw new Error(message);
    }).catch((error: unknown) => {
      this.emit({
        message: error instanceof Error ? error.message : "无法打开下载内容。",
        sessionId,
        type: "error",
      });
    });
  }

  private showWorkspaceAddMenu(
    input: Extract<ManagedBrowserCommandInput, { command: "showWorkspaceAddMenu" }>,
  ): void {
    const window = this.requireWindow();
    this.requireSession(input.sessionId);
    const emitAction = (
      action: Extract<ManagedBrowserEvent, { type: "workspaceAddMenu" }>["action"],
    ): void => {
      this.emit({ action, sessionId: input.sessionId, type: "workspaceAddMenu" });
    };
    const template: MenuItemConstructorOptions[] = [
      { click: () => emitAction("openGitReview"), enabled: input.canOpenGitReview, label: "审阅" },
      { click: () => emitAction("openTerminal"), enabled: input.canOpenTerminal, label: "终端" },
      { click: () => emitAction("openBrowser"), label: "浏览器" },
      { click: () => emitAction("openFiles"), label: "文件" },
      { click: () => emitAction("createSideChat"), enabled: input.canCreateSideChat, label: "子对话" },
    ];
    Menu.buildFromTemplate(template).popup({ window, x: input.x, y: input.y });
  }

  private showWorkspaceTabMenu(
    input: Extract<ManagedBrowserCommandInput, { command: "showWorkspaceTabMenu" }>,
  ): void {
    const window = this.requireWindow();
    this.requireSession(input.sessionId);
    const emitAction = (
      action: Extract<ManagedBrowserEvent, { type: "workspaceTabMenu" }>["action"],
    ): void => {
      this.emit({ action, sessionId: input.sessionId, type: "workspaceTabMenu" });
    };
    const template: MenuItemConstructorOptions[] = [
      { click: () => emitAction("close"), label: "关闭" },
      { click: () => emitAction("closeOthers"), enabled: input.canCloseOthers, label: "关闭其他" },
      { click: () => emitAction("closeAll"), label: "关闭全部" },
    ];
    Menu.buildFromTemplate(template).popup({ window, x: input.x, y: input.y });
  }

  private runMenuAction(
    sessionId: string,
    action: () => Promise<void>,
    fallbackMessage: string,
  ): void {
    void action().catch((error: unknown) => {
      if (isCancelledBrowserAction(error)) return;
      this.emit({
        message: error instanceof Error ? error.message : fallbackMessage,
        sessionId,
        type: "error",
      });
    });
  }

  private async confirmAndClearBrowsingData(
    window: BrowserWindow,
    page: ManagedBrowserPage,
  ): Promise<void> {
    const result = await dialog.showMessageBox(window, {
      buttons: ["取消", "清除"],
      cancelId: 0,
      defaultId: 0,
      message: "清除内置浏览器的 Cookie、缓存和站点数据？",
      noLink: true,
      title: "清除浏览数据",
      type: "warning",
    });
    if (result.response === 1) await page.clearBrowsingData();
  }

  private emit(event: ManagedBrowserEvent): void {
    const parsed = managedBrowserEventSchema.parse(event);
    for (const listener of this.listeners) listener(parsed);
  }

  private sessionState(sessionId: string): ManagedBrowserSession {
    const session = this.requireSession(sessionId);
    return managedBrowserSessionSchema.parse({ ...session.page.getState(), sessionId,
      ...(session.embedded ? { embedded: true } : {}) });
  }

  private requireSession(sessionId: string): ActiveBrowserSession {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new Error("浏览器标签不存在或已经关闭。");
    return session;
  }

  private requireWindow(): BrowserWindow {
    const window = this.getMainWindow();
    if (window === undefined || window.isDestroyed()) throw new Error("主窗口当前不可用。");
    return window;
  }
}
