import { installPageSecurity } from "./page-security.js";
import { SearchRecovery } from "./search-recovery.js";
import { loadPreviewForCapture, waitForFirstVisiblePaint } from "./preview-paint.js";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  nativeTheme,
  WebContentsView,
  type DownloadItem,
  type Event as ElectronEvent,
  type MenuItemConstructorOptions,
  type Rectangle,
  type WebContents,
} from "electron";
import {
  APPLICATION_DISPLAY_NAME,
  managedBrowserSnapshotSchema,
} from "@agent/protocol";
import type { BrowserPasswordStore } from "../../settings/browser-password-store.js";
import { installBrowserPasswords } from "../browser-password-controller.js";
import {
  buildCursorActionScript,
  buildCursorVisibilityScript,
  type BrowserVirtualCursorAction,
} from "../managed-browser-cursor.js";
import {
  adjacentZoomPercent,
  isCancelledBrowserAction,
  isGoogleVerificationPage,
  SEARCH_ENGINE_URLS,
  browserAutomationPointSchema,
  browserAutomationViewportSchema,
  MANAGED_BROWSER_PARTITION,
  managedBrowserObservationSchema,
  managedBrowserZoomFactor,
  normalizeManagedBrowserUrl,
  reloadManagedBrowserPage,
  resolveBrowserDownloadPath,
  type BrowserDownload,
  type BrowserFindResult,
  type BrowserHistoryEntry,
  type BrowserPageShortcuts,
  type BrowserViewport,
  type ManagedBrowserPage,
} from "./contracts.js";
import {
  applyManagedBrowserColorScheme,
  browserElementActionScript,
  browserElementPointScript,
  browserObservationScript,
  installManagedBrowserSessionPolicy,
  managedBrowserStartPageScript,
} from "./page-scripts.js";

export function createElectronBrowserPage(
  ownerWindow: BrowserWindow,
  shortcuts: BrowserPageShortcuts,
  passwords?: BrowserPasswordStore,
  isolated = false,
  background?: BrowserViewport,
  guest?: import("./guest-host.js").BrowserGuest,
): ManagedBrowserPage {
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    partition: background !== undefined
      ? `browser-background:${randomUUID()}`
      : isolated
        ? `html-preview:${randomUUID()}`
        : MANAGED_BROWSER_PARTITION,
    sandbox: true,
    webSecurity: true,
  };
  const backgroundWindow = background === undefined
    ? undefined
    : new BrowserWindow({
        ...background,
        show: false,
        useContentSize: true,
        frame: false,
        skipTaskbar: true,
        enableLargerThanScreen: true,
        webPreferences: { ...webPreferences, backgroundThrottling: false },
      });
  const window = backgroundWindow ?? ownerWindow;
  let view = backgroundWindow === undefined && guest === undefined
    ? new WebContentsView({
        webPreferences: {
          ...webPreferences,
          ...(isolated ? {} : { preload: path.resolve(__dirname, "../preload/browser-passwords.cjs") }),
        },
      })
    : undefined;
  if (view !== undefined) {
    window.contentView.addChildView(view);
    view.setVisible(false);
  }
  const setBackgroundColor = (color: string): void => {
    if (view !== undefined) view.setBackgroundColor(color);
    else if (!guest) window.setBackgroundColor(color);
  };
  setBackgroundColor(!isolated && nativeTheme.shouldUseDarkColors ? "#171717" : "#ffffff");
  const webContents = guest?.contents ?? view?.webContents ?? window.webContents;
  let latestBounds: Rectangle | undefined;
  let viewVisible = false;
  const firstVisible = view && !isolated ? Promise.withResolvers<void>() : undefined;
  let firstPaint: Promise<void> | undefined;
  let backgroundViewport = background;
  const downloads: BrowserDownload[] = [];
  const history: BrowserHistoryEntry[] = [];
  const stateListeners = new Set<() => void>();
  const errorListeners = new Set<(message: string) => void>();
  const findResultListeners = new Set<(result: BrowserFindResult) => void>();
  let askForDownloadLocation = false;
  let downloadDirectory = "";
  let savePasswords = false;
  let closed = false;
  let colorScheme: "light" | "dark" = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  let zoomPercent = 100;
  let observationSequence = 0;

  const viewport = async (): Promise<{ height: number; width: number }> =>
    browserAutomationViewportSchema.parse(
      await webContents.executeJavaScript("({ height: window.innerHeight, width: window.innerWidth })", true),
    );

  const checkedPoint = async (point: { x: number; y: number }): Promise<{ x: number; y: number }> => {
    const value = browserAutomationPointSchema.parse(point);
    const size = await viewport();
    if (value.x >= size.width || value.y >= size.height) {
      throw new Error(`Browser coordinate (${value.x}, ${value.y}) is outside the ${size.width}x${size.height} viewport.`);
    }
    return value;
  };

  const elementPoint = async (elementId: string): Promise<{ x: number; y: number }> =>
    browserAutomationPointSchema.parse(
      await webContents.executeJavaScript(browserElementPointScript(elementId), true),
    );

  const sendElectronMouseInput = async (
    method: string,
    parameters: Record<string, unknown>,
  ): Promise<void> => {
    if (method !== "Input.dispatchMouseEvent") throw new Error(`Unsupported browser input method: ${method}`);
    const point = await checkedPoint({ x: Number(parameters.x), y: Number(parameters.y) });
    const button = parameters.button === "left"
      || parameters.button === "middle"
      || parameters.button === "right"
      ? parameters.button
      : undefined;
    const clickCount = typeof parameters.clickCount === "number" ? parameters.clickCount : 0;
    window.focus();
    webContents.focus();
    switch (parameters.type) {
      case "mouseMoved":
        webContents.sendInputEvent({
          ...(button === undefined ? {} : { button }),
          type: "mouseMove",
          ...point,
        });
        return;
      case "mousePressed":
        webContents.sendInputEvent({ button: button ?? "left", clickCount, type: "mouseDown", ...point });
        return;
      case "mouseReleased":
        webContents.sendInputEvent({ button: button ?? "left", clickCount, type: "mouseUp", ...point });
        return;
      case "mouseWheel":
        webContents.sendInputEvent({
          deltaX: Number(parameters.deltaX ?? 0),
          deltaY: Number(parameters.deltaY ?? 0),
          type: "mouseWheel",
          ...point,
        });
        return;
      default:
        throw new Error(`Unsupported browser mouse event: ${String(parameters.type)}`);
    }
  };

  const withAutomationDebugger = async (
    action: (send: (method: string, parameters: Record<string, unknown>) => Promise<void>) => Promise<void>,
  ): Promise<void> => {
    const browserDebugger = webContents.debugger;
    if (!browserDebugger.isAttached()) {
      try {
        browserDebugger.attach("1.3");
      } catch {
        if (background !== undefined) throw new Error("Background browser input requires the Chromium automation connection.");
        await action(sendElectronMouseInput);
        return;
      }
    }
    await action(async (method, parameters) => {
      await browserDebugger.sendCommand(method, parameters);
    });
  };

  const movePointer = async (
    send: (method: string, parameters: Record<string, unknown>) => Promise<void>,
    point: { x: number; y: number },
    button?: "left" | "middle" | "right",
  ): Promise<void> => send("Input.dispatchMouseEvent", {
    ...(button === undefined ? {} : { button }),
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });

  const animateVirtualCursor = async (action: BrowserVirtualCursorAction): Promise<void> => {
    if (background !== undefined || closed || webContents.isDestroyed()) return;
    try {
      await webContents.executeJavaScript(buildCursorActionScript(action), true);
    } catch {
      // Visual cursor overlay failure must never break browser automation.
    }
  };

  const setVirtualCursorVisible = async (visible: boolean): Promise<void> => {
    if (background !== undefined || closed || webContents.isDestroyed()) return;
    try {
      await webContents.executeJavaScript(buildCursorVisibilityScript(visible), true);
    } catch {
      // Ignore overlay visibility toggles on unloaded/destroyed frames.
    }
  };

  const applyZoomPercent = (percent: number): void => {
    zoomPercent = Math.min(500, Math.max(25, Math.round(percent)));
    webContents.setZoomFactor(background === undefined ? managedBrowserZoomFactor(zoomPercent) : zoomPercent / 100);
  };

  const emitState = (): void => {
    for (const listener of stateListeners) listener();
  };

  const emitError = (message: string): void => {
    for (const listener of errorListeners) listener(message);
  };

  const passwordController = passwords === undefined
    ? undefined
    : installBrowserPasswords(webContents, window, passwords, () => savePasswords, emitError);

  const applyBackgroundViewport = async (): Promise<void> => {
    if (background !== undefined && view === undefined) {
      await withAutomationDebugger(async (send) => {
        // A renderer must exist before Chromium can apply its device metrics.
        await send("Emulation.setDeviceMetricsOverride", {
          ...backgroundViewport,
          deviceScaleFactor: 1,
          mobile: false,
        });
      });
    }
  };

  const security = installPageSecurity(webContents, ownerWindow, !isolated && !background, emitState);
  const showStartPage = async (): Promise<void> => {
    await webContents.loadURL("about:blank");
    await applyBackgroundViewport();
    await webContents.executeJavaScript(managedBrowserStartPageScript(), true);
  };

  const recordHistory = (url: string): void => {
    if (!/^https?:/iu.test(url)) return;
    const previous = history[0];
    if (previous?.url === url) {
      previous.visitedAt = new Date().toISOString();
      return;
    }
    history.unshift({ title: webContents.getTitle(), url, visitedAt: new Date().toISOString() });
    if (history.length > 100) history.length = 100;
  };

  const handleDownload = (
    event: ElectronEvent,
    item: DownloadItem,
    source: WebContents,
  ): void => {
    if (source.id !== webContents.id) return;
    if (background !== undefined) {
      event.preventDefault();
      return;
    }
    const download: BrowserDownload = {
      fileName: item.getFilename() || "download",
      receivedBytes: 0,
      savePath: "",
      state: "progressing",
      totalBytes: Math.max(0, item.getTotalBytes()),
    };
    if (askForDownloadLocation) {
      item.setSaveDialogOptions({
        defaultPath: path.join(downloadDirectory || app.getPath("downloads"), path.basename(download.fileName)),
      });
    } else {
      download.savePath = resolveBrowserDownloadPath(
        download.fileName,
        downloads,
        downloadDirectory || app.getPath("downloads"),
      );
      item.setSavePath(download.savePath);
    }
    downloads.unshift(download);
    if (downloads.length > 50) downloads.length = 50;
    const updateDownload = (state: BrowserDownload["state"]): void => {
      download.receivedBytes = Math.max(0, item.getReceivedBytes());
      download.totalBytes = Math.max(0, item.getTotalBytes());
      download.savePath = item.getSavePath();
      download.state = state;
    };
    item.on("updated", (_downloadEvent, state) => updateDownload(state));
    item.once("done", (_downloadEvent, state) => updateDownload(state));
  };

  const downloadSession = webContents.session;
  downloadSession.on("will-download", handleDownload);
  webContents.on("did-start-loading", emitState);
  let search: SearchRecovery | undefined;
  webContents.on("did-stop-loading", () => {
    if (closed || webContents.isDestroyed()) return;
    const current = webContents.getURL();
    const retry = search?.finish(current);
    search = undefined;
    if (retry) {
      // One GET in the same partition. Never reload a submitted form.
      void webContents.loadURL(current).catch((reason: unknown) => {
        if (!closed && !webContents.isDestroyed() && !isCancelledBrowserAction(reason)
          && webContents.getURL() === current) emitError("Google 页面未能加载，请点击地址栏左侧的刷新按钮。");
      });
    }
    emitState();
  });
  webContents.on("devtools-closed", () => {
    if (closed || webContents.isDestroyed()) return;
    void applyManagedBrowserColorScheme(webContents, colorScheme, !isolated).catch((error: unknown) => {
      emitError(error instanceof Error ? error.message : "浏览器主题恢复失败。");
    });
  });
  webContents.on("did-navigate", (_event, url, status) => {
    search?.commit(url, status);
    if (status === 429 && guest && !isolated) {
      const destination = new URL(url);
      if (isGoogleVerificationPage(destination)) {
        emitError("Google 要求验证（429）。请在当前页完成验证，或点击地址栏右侧的外部打开按钮。");
      } else {
        const search = Object.values(SEARCH_ENGINE_URLS).some(engine => new URL(engine).origin === destination.origin);
        emitError(search ? "搜索引擎暂时限制了访问（429），请稍后重试。" : "网站暂时限制了访问（429），请稍后重试。");
      }
    }
    if (background === undefined) applyZoomPercent(zoomPercent);
    recordHistory(url);
    emitState();
  });
  webContents.on("did-navigate-in-page", emitState);
  webContents.on("page-title-updated", (_event, title) => {
    const current = history.find((entry) => entry.url === webContents.getURL());
    if (current !== undefined) current.title = title;
    emitState();
  });
  webContents.on("zoom-changed", (event, direction) => {
    event.preventDefault();
    applyZoomPercent(adjacentZoomPercent(zoomPercent, direction));
    emitState();
  });
  webContents.on("context-menu", (_event, params) => {
    if (background !== undefined) return;
    const selectedText = params.selectionText.trim();
    const template: MenuItemConstructorOptions[] = [];
    if (selectedText.length > 0) {
      template.push(
        {
          accelerator: "CmdOrCtrl+L",
          click: () => shortcuts.onQuoteSelection({
            pageTitle: webContents.getTitle(),
            pageUrl: webContents.getURL(),
            text: selectedText,
          }),
          label: "引用到对话",
        },
        { label: "复制", role: "copy" },
        { type: "separator" },
      );
    } else if (params.isEditable) {
      template.push(
        { label: "剪切", role: "cut" },
        { label: "复制", role: "copy" },
        { label: "粘贴", role: "paste" },
        { type: "separator" },
      );
    }
    template.push(
      {
        click: () => { if (webContents.navigationHistory.canGoBack()) webContents.navigationHistory.goBack(); },
        enabled: webContents.navigationHistory.canGoBack(),
        label: "后退",
      },
      {
        click: () => { if (webContents.navigationHistory.canGoForward()) webContents.navigationHistory.goForward(); },
        enabled: webContents.navigationHistory.canGoForward(),
        label: "前进",
      },
      {
        click: () => webContents.reload(),
        label: "重新加载",
      },
    );
    if (params.linkURL.trim().length > 0) {
      template.push(
        { type: "separator" },
        {
          click: () => clipboard.writeText(params.linkURL),
          label: "复制链接地址",
        },
      );
    }
    Menu.buildFromTemplate(template).popup({ window });
  });
  webContents.on("before-input-event", (event, input) => {
    if (background !== undefined) return;
    if (input.type !== "keyDown" || (!input.control && !input.meta) || input.alt) return;
    const key = input.key.toLocaleLowerCase();
    if (key === "f") {
      event.preventDefault();
      if (input.shift) shortcuts.onGlobalSearch();
      else shortcuts.onFind();
      return;
    }
    if (!input.shift && key === "l") {
      event.preventDefault();
      void webContents.executeJavaScript("window.getSelection()?.toString() ?? ''", true).then((selected: unknown) => {
        if (typeof selected !== "string") return;
        const text = selected.trim();
        if (text.length === 0) return;
        shortcuts.onQuoteSelection({
          pageTitle: webContents.getTitle(),
          pageUrl: webContents.getURL(),
          text,
        });
      }).catch(() => undefined);
    }
  });
  webContents.on("found-in-page", (_event, result) => {
    if (!result.finalUpdate) return;
    for (const listener of findResultListeners) {
      listener({ activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches });
    }
  });
  webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (errorCode === -3) return;
    if (!isMainFrame) {
      const current = guest && !isolated ? URL.parse(webContents.getURL()) : null;
      if (current && isGoogleVerificationPage(current) && URL.parse(validatedUrl)?.pathname.startsWith("/recaptcha/")) {
        emitError("Google 验证控件未能加载，请刷新当前页后再试。");
      }
      return;
    }
    if (search?.fail(validatedUrl, errorDescription)) return;
    const failed = URL.parse(validatedUrl);
    if (guest && !isolated && failed && isGoogleVerificationPage(failed)) {
      emitError("Google 验证页未能加载，请点击地址栏左侧的刷新按钮。");
      return;
    }
    if (!security.fail(validatedUrl, errorDescription)) {
      emitError(errorDescription || `网页加载失败（${errorCode}），请刷新重试。`);
    }
  });
  const checkNavigation = (event: { url: string; preventDefault(): void }): void => {
    try {
      normalizeManagedBrowserUrl(event.url);
    } catch {
      event.preventDefault();
      emitError("已阻止非 HTTP/HTTPS 页面导航。");
    }
  };
  webContents.on("will-navigate", checkNavigation);
  if (guest) webContents.on("will-redirect", event => { if (event.isMainFrame) checkNavigation(event); });
  webContents.setWindowOpenHandler(({ url }) => {
    try {
      void webContents.loadURL(normalizeManagedBrowserUrl(url)).catch((error: unknown) => {
        if (!security.fail(url, error)) emitError("网页打开失败，请检查网址。");
      });
    } catch (error) {
      emitError(error instanceof Error ? error.message : "网页打开失败。");
    }
    return { action: "deny" };
  });
  installManagedBrowserSessionPolicy(webContents.session);

  const load = async (url: string): Promise<void> => {
    const attempt = guest && !isolated ? SearchRecovery.begin(url) : undefined;
    search = attempt;
    if (background && isolated && new URL(url).hostname === "127.0.0.1") {
      return loadPreviewForCapture(webContents, async () => {
        await applyManagedBrowserColorScheme(webContents, colorScheme, false, url);
        await applyBackgroundViewport();
      });
    }
    try {
      await applyManagedBrowserColorScheme(webContents, colorScheme, !isolated, url);
    } catch (error) {
      if (attempt?.retrying) return;
      if (!closed && !isCancelledBrowserAction(error) && (security.state() || security.fail(url, error))) return;
      // Some search pages commit and immediately initiate their own second navigation.
      // Let that navigation report its actual result instead of closing the guest.
      if (!guest || isolated || !isCancelledBrowserAction(error) || webContents.isDestroyed()
        || webContents.getURL() !== url || !webContents.isLoadingMainFrame()) throw error;
    }
    await applyBackgroundViewport();
  };

  return {
    back: () => {
      if (webContents.navigationHistory.canGoBack()) webContents.navigationHistory.goBack();
    },
    capture: async () => {
      if (firstVisible && !firstPaint) {
        firstPaint = waitForFirstVisiblePaint(webContents, firstVisible.promise).catch(() => { firstPaint = undefined; });
      }
      if (firstPaint) await firstPaint;
      if (guest && !isolated) {
        // Input may be acknowledged before the compositor has presented its result.
        await webContents.executeJavaScriptInIsolatedWorld(1001, [{
          code: `new Promise(resolve => {
            let frame;
            const finish = () => { clearTimeout(timer); cancelAnimationFrame(frame); resolve(true); };
            const timer = setTimeout(finish, 350);
            frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
          })`,
        }]);
      }
      await setVirtualCursorVisible(false);
      const sourceImage = await webContents.capturePage(undefined, { stayHidden: background !== undefined })
        .finally(() => setVirtualCursorVisible(true));
      if (sourceImage.isEmpty()) throw new Error("The browser has not rendered a screenshot yet. Wait for the page and retry.");
      const size = await viewport();
      const sourceSize = sourceImage.getSize();
      const image = sourceSize.width === size.width && sourceSize.height === size.height
        ? sourceImage
        : sourceImage.resize({ height: size.height, quality: "best", width: size.width });
      return managedBrowserSnapshotSchema.parse({
        data: image.toJPEG(76).toString("base64"),
        height: size.height,
        mimeType: "image/jpeg",
        width: size.width,
      });
    },
    clearBrowsingData: async () => {
      passwordController?.refresh();
      await webContents.session.clearData();
      history.length = 0;
      await reloadManagedBrowserPage(
        webContents.getURL(),
        () => webContents.reload(),
        showStartPage,
      );
    },
    close: () => {
      if (closed) return;
      closed = true;
      firstVisible?.resolve();
      security.dispose();
      passwordController?.dispose();
      stateListeners.clear();
      errorListeners.clear();
      findResultListeners.clear();
      if (view !== undefined && !ownerWindow.isDestroyed()) ownerWindow.contentView.removeChildView(view);
      if (guest || !webContents.isDestroyed()) downloadSession.removeListener("will-download", handleDownload);
      if (webContents.isDestroyed()) { guest?.release(); return; }
      if (webContents.debugger.isAttached()) webContents.debugger.detach();
      if (guest) guest.release();
      else if (backgroundWindow !== undefined) backgroundWindow.destroy();
      else if (!webContents.isDestroyed()) webContents.close();
    },
    forward: () => {
      if (webContents.navigationHistory.canGoForward()) webContents.navigationHistory.goForward();
    },
    findInPage: (query, options) => {
      if (query.length > 0) webContents.findInPage(query, options);
    },
    getDownloads: () => downloads.map((download) => ({ ...download })),
    getHistory: () => history.map((entry) => ({ ...entry })),
    getState: () => ({
      canGoBack: webContents.navigationHistory.canGoBack(),
      canGoForward: webContents.navigationHistory.canGoForward(),
      isLoading: webContents.isLoading(),
      title: webContents.getTitle(),
      url: webContents.getURL() === "about:blank" ? "" : webContents.getURL(),
      zoomPercent,
      ...security.state(),
    }),
    confirmCertificate: async () => {
      const target = await security.confirmCertificate();
      if (target) await load(target);
    },
    load,

    onError: (listener) => {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    onFindResult: (listener) => {
      findResultListeners.add(listener);
      return () => findResultListeners.delete(listener);
    },
    onStateChanged: (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    openDevTools: () => {
      if (webContents.debugger.isAttached()) webContents.debugger.detach();
      webContents.openDevTools({ mode: "detach" });
    },
    interact: async (input) => {
      switch (input.kind) {
        case "scroll": {
          const size = await viewport();
          const point = await checkedPoint({
            x: input.x ?? Math.floor(size.width / 2),
            y: input.y ?? Math.floor(size.height / 2),
          });
          await animateVirtualCursor({ kind: "scroll", x: point.x, y: point.y });
          await withAutomationDebugger(async (send) => {
            await send("Input.dispatchMouseEvent", {
              deltaX: input.deltaX,
              deltaY: input.deltaY,
              type: "mouseWheel",
              x: point.x,
              y: point.y,
            });
          });
          return;
        }
        case "key": {
          if (background !== undefined) {
            const modifiers = input.modifiers.reduce((bits, modifier) => bits | ({ alt: 1, control: 2, meta: 4, shift: 8 }[modifier]), 0);
            await withAutomationDebugger(async (send) => {
              const key = input.key === "Space" ? " " : input.key;
              const activation = key === "Enter" ? { code: "Enter", windowsVirtualKeyCode: 13 }
                : key === " " ? { code: "Space", windowsVirtualKeyCode: 32 } : {};
              const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
              const event = { key, modifiers, ...activation };
              await send("Input.dispatchKeyEvent", {
                ...event,
                type: "keyDown",
                ...(text !== undefined && (modifiers & 7) === 0 ? { text, unmodifiedText: text } : {}),
              });
              await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
            });
            return;
          }
          window.focus();
          webContents.focus();
          const event = { keyCode: input.key, modifiers: input.modifiers };
          webContents.sendInputEvent({ ...event, type: "keyDown" });
          if (input.key.length === 1 && !input.modifiers.some((modifier) => modifier !== "shift")) {
            webContents.sendInputEvent({ ...event, type: "char" });
          }
          webContents.sendInputEvent({ ...event, type: "keyUp" });
          return;
        }
        case "type":
          if (background !== undefined) {
            await withAutomationDebugger(async (send) => { await send("Input.insertText", { text: input.text }); });
            return;
          }
          window.focus();
          webContents.focus();
          await webContents.insertText(input.text);
          return;
        case "click": {
          const point = input.elementId === undefined
            ? await checkedPoint({ x: input.x ?? -1, y: input.y ?? -1 })
            : await elementPoint(input.elementId);
          await animateVirtualCursor({ kind: "click", x: point.x, y: point.y });
          await withAutomationDebugger(async (send) => {
            await movePointer(send, point);
            for (let clickCount = 1; clickCount <= input.clickCount; clickCount += 1) {
              await send("Input.dispatchMouseEvent", {
                button: input.button,
                clickCount,
                type: "mousePressed",
                x: point.x,
                y: point.y,
              });
              await send("Input.dispatchMouseEvent", {
                button: input.button,
                clickCount,
                type: "mouseReleased",
                x: point.x,
                y: point.y,
              });
            }
          });
          return;
        }
        case "move": {
          const point = input.elementId === undefined
            ? await checkedPoint({ x: input.x ?? -1, y: input.y ?? -1 })
            : await elementPoint(input.elementId);
          await animateVirtualCursor({ kind: "move", x: point.x, y: point.y });
          await withAutomationDebugger(async (send) => movePointer(send, point));
          return;
        }
        case "mouseDown":
        case "mouseUp": {
          const point = await checkedPoint(input);
          await animateVirtualCursor({
            kind: input.kind === "mouseDown" ? "down" : "up",
            x: point.x,
            y: point.y,
          });
          await withAutomationDebugger(async (send) => {
            await movePointer(send, point);
            await send("Input.dispatchMouseEvent", {
              button: input.button,
              clickCount: 1,
              type: input.kind === "mouseDown" ? "mousePressed" : "mouseReleased",
              x: point.x,
              y: point.y,
            });
          });
          return;
        }
        case "drag": {
          const points = await Promise.all(input.path.map((point) => checkedPoint(point)));
          const first = points[0];
          const last = points.at(-1);
          if (first === undefined || last === undefined) throw new Error("A drag path requires at least two points.");
          await animateVirtualCursor({ kind: "move", x: first.x, y: first.y });
          await animateVirtualCursor({ kind: "down", x: first.x, y: first.y });
          await withAutomationDebugger(async (send) => {
            await movePointer(send, first);
            await send("Input.dispatchMouseEvent", {
              button: input.button,
              clickCount: 1,
              type: "mousePressed",
              x: first.x,
              y: first.y,
            });
            for (const point of points.slice(1)) {
              await animateVirtualCursor({ kind: "move", x: point.x, y: point.y });
              await movePointer(send, point, input.button);
            }
            await send("Input.dispatchMouseEvent", {
              button: input.button,
              clickCount: 1,
              type: "mouseReleased",
              x: last.x,
              y: last.y,
            });
          });
          await animateVirtualCursor({ kind: "up", x: last.x, y: last.y });
          return;
        }
        case "fill": {
          const point: unknown = await webContents.executeJavaScript(
            browserElementActionScript(input.elementId, "fill", input.text),
            true,
          );
          const parsedPoint = browserAutomationPointSchema.safeParse(point);
          if (parsedPoint.success) await animateVirtualCursor({ kind: "click", ...parsedPoint.data });
          return;
        }
        case "select": {
          const point: unknown = await webContents.executeJavaScript(
            browserElementActionScript(input.elementId, "select", input.value),
            true,
          );
          const parsedPoint = browserAutomationPointSchema.safeParse(point);
          if (parsedPoint.success) await animateVirtualCursor({ kind: "click", ...parsedPoint.data });
          return;
        }
      }
    },
    observe: async () => managedBrowserObservationSchema.parse(
      await webContents.executeJavaScript(browserObservationScript(++observationSequence), true),
    ),
    print: () => new Promise<void>((resolve, reject) => {
      webContents.print({ printBackground: true }, (success, failureReason) => {
        if (success) {
          resolve();
          return;
        }
        reject(new Error(failureReason || "打印未完成。"));
      });
    }),
    reload: () => security.state() ? load(security.state()!.url) : reloadManagedBrowserPage(
      webContents.getURL(),
      () => webContents.reload(),
      showStartPage,
    ),
    saveScreenshot: async () => {
      await setVirtualCursorVisible(false);
      const image = await webContents.capturePage().finally(() => setVirtualCursorVisible(true));
      const png = image.toPNG();
      const timestamp = new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/u, "");
      const fileName = `${APPLICATION_DISPLAY_NAME} 截图 ${timestamp}.png`;
      const savePath = resolveBrowserDownloadPath(fileName, downloads);
      await writeFile(savePath, png);
      downloads.unshift({
        fileName,
        receivedBytes: png.byteLength,
        savePath,
        state: "completed",
        totalBytes: png.byteLength,
      });
      if (downloads.length > 50) downloads.length = 50;
    },
    setAskForDownloadLocation: (enabled) => {
      askForDownloadLocation = enabled;
    },
    setDownloadDirectory: (directory) => { downloadDirectory = directory; },
    setSavePasswords: (enabled) => {
      savePasswords = enabled;
      passwordController?.refresh();
    },
    setBounds: (bounds) => {
      if (guest) return;
      latestBounds = bounds;
      if (view !== undefined) view.setBounds(bounds);
      else window.setContentSize(bounds.width, bounds.height);
      if (background !== undefined && view === undefined) {
        backgroundViewport = { width: bounds.width, height: bounds.height };
        if (webContents.getURL() !== "") {
          void applyBackgroundViewport().catch((error: unknown) =>
            emitError(error instanceof Error ? error.message : "Browser viewport failed."));
        }
      }
    },
    setColorScheme: async (nextColorScheme) => {
      const changed = colorScheme !== nextColorScheme;
      colorScheme = nextColorScheme;
      setBackgroundColor(!isolated && nextColorScheme === "dark" ? "#171717" : "#ffffff");
      await applyManagedBrowserColorScheme(
        webContents,
        nextColorScheme,
        !isolated,
        undefined,
        changed && !security.state() && /^https?:/iu.test(webContents.getURL()),
      );
    },
    setVisible: (visible) => {
      if (guest) return;
      if (visible && view === undefined) {
        // Adopt the same live page; opening its sidebar tab never reloads it.
        view = new WebContentsView({ webContents });
        ownerWindow.contentView.addChildView(view);
        if (latestBounds !== undefined) view.setBounds(latestBounds);
        // The visible native view now owns the viewport. A persistent device
        // override would resize Chromium a second time on every divider move.
        void withAutomationDebugger(send => send("Emulation.clearDeviceMetricsOverride", {}))
          .catch((error: unknown) => emitError(error instanceof Error ? error.message : "Browser viewport reset failed."));
      }
      if (view && viewVisible !== visible) {
        view.setVisible(visible);
        viewVisible = visible;
        if (visible && latestBounds?.width && latestBounds.height) firstVisible?.resolve();
      }
    },
    setZoomPercent: (percent) => {
      if (background === undefined || percent !== zoomPercent) applyZoomPercent(percent);
      emitState();
    },
    showStartPage,
    stop: () => {
      search = undefined;
      webContents.stop();
    },
    stopFindInPage: () => webContents.stopFindInPage("clearSelection"),
    toggleDeviceToolbar: () => {
      const toggle = (): void => {
        const devTools = webContents.devToolsWebContents;
        if (devTools === null || devTools.isDestroyed()) return;
        devTools.sendInputEvent({
          keyCode: "M",
          modifiers: ["control", "shift"],
          type: "keyDown",
        });
        devTools.sendInputEvent({ keyCode: "M", type: "keyUp" });
      };
      if (webContents.isDevToolsOpened()) toggle();
      else {
        webContents.once("devtools-opened", toggle);
        webContents.openDevTools({ mode: "detach" });
      }
    },
    zoomIn: () => {
      applyZoomPercent(adjacentZoomPercent(zoomPercent, "in"));
      emitState();
    },
    zoomOut: () => {
      applyZoomPercent(adjacentZoomPercent(zoomPercent, "out"));
      emitState();
    },
  };
}
