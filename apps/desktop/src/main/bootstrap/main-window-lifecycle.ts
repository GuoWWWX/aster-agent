import { nativeTheme, type BrowserWindow } from "electron";
import { IPC_CHANNELS } from "@agent/protocol";
import { reportMainError, toMainAgentError } from "@agent/core";
import type { ConversationStreamSubscriptions } from "../ipc/conversation-stream-subscriptions.js";
import { registerMainIpcHandlers } from "../ipc/register-main-ipc.js";
import { applyRendererSecurityPolicy, loadRenderer } from "../security/renderer-policy.js";
import { createMainWindow, getAppUserModelId } from "../windows/main-window.js";
import { ConversationBannerWindow } from "../windows/conversation-banner-window.js";
import { WindowsNotificationHistory } from "../windows/windows-notification-history.js";
import { attachNativeConversationAttention } from "../windows/native-conversation-attention.js";
import { NativeOverlayController } from "../windows/native-overlay-controller.js";
import { VoiceFloatingWindowController } from "../windows/voice-floating-window.js";
import { WindowCloseController } from "../windows/window-close-controller.js";
import type { DesktopServices } from "./desktop-services.js";

export function reportUnhandledError(
  reason: unknown,
  operation: string,
  details: Record<string, unknown> = {},
): void {
  const error = toMainAgentError(reason, { operation });
  reportMainError(
    { ...error, details: { ...error.details, ...details } },
    reason,
  );
}

export function reportStartupError(error: unknown): void {
  reportUnhandledError(error, "electron.startup");
}

export function focusMainWindow(window: BrowserWindow | undefined): void {
  if (window === undefined || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export type MainWindowLifecycleContext = {
  beginWindowCloseQuit: () => void;
  conversationEventStreams: ConversationStreamSubscriptions;
  disposeCurrentIpcHandlers: () => void;
  getMainWindow: () => BrowserWindow | undefined;
  getServices: () => DesktopServices;
  sendConversationRunEvent: (event: unknown) => void;
  setDisposeIpcHandlers: (dispose: (() => void) | undefined) => void;
  setMainWindow: (window: BrowserWindow | undefined) => void;
  setWindowCloseController: (controller: WindowCloseController | undefined) => void;
  stopOwnedDesktopWork: () => Promise<void>;
  tryGetServices: () => DesktopServices | undefined;
};

export async function openMainWindow(context: MainWindowLifecycleContext): Promise<void> {
  const currentServices = context.getServices();
  currentServices.agentRuntime.resumeAfterWindowOpen();
  // Seed the first frame from disk. Once mounted, the renderer owns live theme updates.
  const { themeMode, themeId, wallpaper } = currentServices.applicationSettings.getConfiguration().appearance;
  const window = createMainWindow({
    hasWallpaper: wallpaper.kind !== "none",
    isDark: themeMode === "system" ? nativeTheme.shouldUseDarkColors : themeMode === "dark",
    theme: themeId === null ? null : currentServices.pluginCatalog.resolveEnabledTheme(themeId),
  });
  let rendererRecoveryAttempted = false;
  context.setMainWindow(window);
  context.setWindowCloseController(
    new WindowCloseController(
      window,
      currentServices.applicationSettings,
      (error) => reportUnhandledError(error, "desktop.window_close"),
    ),
  );
  const disposeAttention = attachNativeConversationAttention(
    window,
    currentServices.database,
    currentServices.computerAccess,
    currentServices.conversationControl,
    process.platform === "win32" ? new ConversationBannerWindow(
      window,
      () => currentServices.applicationSettings.getConfiguration().appearance.themeMode,
      new WindowsNotificationHistory(getAppUserModelId()),
    ) : undefined,
  );
  window.once("closed", disposeAttention);
  const detachBrowserRenderer = currentServices.managedBrowser.attachRenderer(
    window,
    (error) => reportUnhandledError(error, "browser.renderer_cleanup"),
  );
  window.once("closed", detachBrowserRenderer);
  const voiceFloatingWindow = new VoiceFloatingWindowController(window, (action) => {
    if (action === "hang_up") {
      void context.getServices().voice.stopSession().catch(() => undefined);
    }
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.voiceEvent, { action, type: "floating.action" });
    }
  });
  window.once("closed", voiceFloatingWindow.dispose);
  context.setDisposeIpcHandlers(
    registerMainIpcHandlers(
      context.getMainWindow,
      { ...currentServices, voiceFloatingWindow },
      {
        resumePendingMessages: process.env.AGENT_SKIP_PENDING_RUN_RESUMPTION !== "1",
        emitConversationRunEvent: context.sendConversationRunEvent,
        eventStreams: context.conversationEventStreams,
      },
    ),
  );
  const nativeOverlay = new NativeOverlayController(window);
  const rendererTarget = applyRendererSecurityPolicy(window, nativeOverlay);

  window.webContents.on("console-message", (details) => {
    if (details.level === "error") reportUnhandledError(new Error(details.message), "electron.renderer_console");
  });

  window.webContents.on("preload-error", (_event, preloadPath, error) => {
    reportUnhandledError(error, "electron.preload", { preloadPath });
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    reportUnhandledError(
      new Error(`Renderer process exited: ${details.reason} (${details.exitCode}).`),
      "electron.renderer",
      { exitCode: details.exitCode, reason: details.reason },
    );
    if (
      details.reason !== "clean-exit" &&
      !rendererRecoveryAttempted &&
      !window.isDestroyed()
    ) {
      rendererRecoveryAttempted = true;
      void loadRenderer(window, rendererTarget).catch(reportStartupError);
    }
  });

  window.on("unresponsive", () => {
    reportUnhandledError(
      new Error("The main renderer window became unresponsive."),
      "electron.renderer_unresponsive",
    );
  });

  let timelinePrefetchTimer: ReturnType<typeof setTimeout> | undefined;
  let voiceWarmUpTimer: ReturnType<typeof setTimeout> | undefined;

  window.once("closed", () => {
    if (timelinePrefetchTimer !== undefined) {
      clearTimeout(timelinePrefetchTimer);
      timelinePrefetchTimer = undefined;
    }
    if (voiceWarmUpTimer !== undefined) {
      clearTimeout(voiceWarmUpTimer);
      voiceWarmUpTimer = undefined;
    }
    nativeOverlay.dispose();
    if (context.getMainWindow() === window) {
      context.beginWindowCloseQuit();
      context.setWindowCloseController(undefined);
      context.disposeCurrentIpcHandlers();
      context.setDisposeIpcHandlers(undefined);
      context.setMainWindow(undefined);
      void context.stopOwnedDesktopWork().catch((error: unknown) => reportUnhandledError(error, "desktop.window_closed"));
    }
  });

  window.once("ready-to-show", () => {
    window.show();
  });
  window.webContents.once("did-finish-load", () => {
    const activeServices = context.tryGetServices();
    activeServices?.teamWorkItems.resumeQueued(context.sendConversationRunEvent);
    if (timelinePrefetchTimer !== undefined) {
      clearTimeout(timelinePrefetchTimer);
    }
    timelinePrefetchTimer = setTimeout(() => {
      timelinePrefetchTimer = undefined;
      const latestServices = context.tryGetServices();
      latestServices?.conversationReads.warmUp();
      void latestServices?.eventProjector.prefetchRecentTimelines(4).catch((error: unknown) =>
        reportUnhandledError(error, "desktop.timeline_prefetch"),
      );
    }, 350);
    timelinePrefetchTimer.unref();
    if (voiceWarmUpTimer !== undefined) {
      clearTimeout(voiceWarmUpTimer);
    }
    voiceWarmUpTimer = setTimeout(() => {
      voiceWarmUpTimer = undefined;
      void context.tryGetServices()?.voice.warmUp().catch((error: unknown) =>
        reportUnhandledError(error, "desktop.voice_warmup"),
      );
    }, 2_200);
    voiceWarmUpTimer.unref();
  });
  await loadRenderer(window, rendererTarget);
}
