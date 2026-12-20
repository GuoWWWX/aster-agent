import { app, BrowserWindow } from "electron";
import os from "node:os";
import path from "node:path";
import {
  APPLICATION_STORAGE_ID,
  ARCHIVED_CONVERSATION_RETENTION_DAYS,
  conversationRunEventSchema,
} from "@agent/protocol";
import { reportMainError, toMainAgentError } from "@agent/core";
import { ConversationStreamSubscriptions } from "../ipc/conversation-stream-subscriptions.js";
import { initializeElectronUserDataPath } from "@agent/core";
import { ApplicationStorageLocationStore } from "../storage/application-storage-location-store.js";
import { registerWallpaperProtocolScheme } from "../settings/wallpaper-protocol.js";
import { inMainStage, monitorMainThread } from "../diagnostics/main-thread-monitor.js";
import { unpackedExecutablePath } from "../tools/bundled-executable-path.js";
import { publishConversationAttentionEvent } from "../windows/conversation-attention.js";
import { getAppUserModelId } from "../windows/main-window.js";
import { resolveExistingAppIconPath } from "../windows/app-icon.js";
import { registerDevelopmentNotificationBrand } from "../windows/windows-notification-brand.js";
import type { WindowCloseController } from "../windows/window-close-controller.js";
import { parseBackendSendCommand } from "./backend-command.js";
import { dispatchBackendSendCommand as submitBackendSendCommand } from "./backend-command-dispatch.js";
import { initializeServices, type DesktopServices } from "./desktop-services.js";
import { stopDesktopWork } from "./desktop-work-lifecycle.js";
import { loadLocalEnvironment } from "./local-environment.js";
import {
  focusMainWindow,
  openMainWindow,
  reportStartupError,
  reportUnhandledError,
} from "./main-window-lifecycle.js";

const ARCHIVED_CONVERSATION_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1_000;

let mainWindow: BrowserWindow | undefined;
let windowCloseController: WindowCloseController | undefined;
let disposeIpcHandlers: (() => void) | undefined;
let services: DesktopServices | undefined;
let archivedConversationCleanupTimer: ReturnType<typeof setInterval> | undefined;
let stoppingDesktopWork: Promise<void> | undefined;
let shutdownPromise: Promise<void> | undefined;
let shutdownComplete = false;

function stopOwnedDesktopWork(): Promise<void> {
  if (stoppingDesktopWork !== undefined) return stoppingDesktopWork;
  if (services === undefined) return Promise.resolve();
  stoppingDesktopWork = stopDesktopWork(services).finally(() => { stoppingDesktopWork = undefined; });
  return stoppingDesktopWork;
}

async function shutdownDesktop(): Promise<void> {
  disposeIpcHandlers?.();
  disposeIpcHandlers = undefined;
  if (archivedConversationCleanupTimer !== undefined) {
    clearInterval(archivedConversationCleanupTimer);
    archivedConversationCleanupTimer = undefined;
  }
  // Drain admitted UI mutations before stopping the Runtime they can start.
  // Closing command admission does not suppress its terminal journal writes.
  const intake = await Promise.allSettled([
    services?.localControl.close(),
    services?.conversationLifecycle.stopConversationCreations(),
    services?.conversationLifecycle.stopAwaitableCommands(),
  ]);
  const results = [...intake, ...await Promise.allSettled([
    stopOwnedDesktopWork(),
    services?.appUpdates.dispose(),
  ])];
  for (const result of results) {
    if (result.status === "rejected") reportUnhandledError(result.reason, "desktop.shutdown");
  }
  await services?.agentServer.dispose();
  await services?.conversationReads.dispose();
  try {
    services?.eventProjector.checkpointInactiveConversations();
  } catch (error) {
    reportMainError(toMainAgentError(error, { operation: "thread_log.shutdown_checkpoint" }), error);
  }
  services?.htmlPreviews.dispose();
  services?.screenPresentation.dispose();
  services?.virtualDisplayPreview.dispose();
  services?.computerAccess.cancelAll();
  services?.computerUse.stop();
  services?.database.close();
  services = undefined;
}

registerWallpaperProtocolScheme();
loadLocalEnvironment();
const applicationStorageLocation = new ApplicationStorageLocationStore({
  configurationPath: path.join(
    app.getPath("appData"),
    APPLICATION_STORAGE_ID,
    "storage-location.json",
  ),
  environment: process.env,
  homeDirectory: os.homedir(),
});
const startupStorageLocation = applicationStorageLocation.getLocation();
const preferredStoragePath = startupStorageLocation.source === "custom"
  ? startupStorageLocation.activePath
  : undefined;
const legacyUserDataPath = app.commandLine.hasSwitch("user-data-dir")
  ? path.join(app.getPath("appData"), app.getName())
  : app.getPath("userData");
const legacyPackageUserDataPath = path.join(app.getPath("appData"), "@agent", "desktop");
const electronUserDataPath = initializeElectronUserDataPath({
  environment: process.env,
  legacyRootPath: legacyUserDataPath,
  ...(preferredStoragePath === undefined ? {} : { preferredPath: preferredStoragePath }),
});
if (path.resolve(app.getPath("userData")) !== path.resolve(electronUserDataPath)) {
  app.setPath("userData", electronUserDataPath);
}
const hasSingleInstanceLock = app.requestSingleInstanceLock();

function getServices(): DesktopServices {
  if (services === undefined) {
    throw new Error("Desktop services were not initialized.");
  }
  return services;
}

const conversationEventStreams = new ConversationStreamSubscriptions();

function sendConversationRunEvent(event: unknown): void {
  const validated = conversationRunEventSchema.parse(event);
  const window = mainWindow;
  inMainStage("event-delivery", () => {
    services?.localControl.publish(validated);
    publishConversationAttentionEvent(validated);
    conversationEventStreams.publish(window === undefined || window.isDestroyed() ? undefined : window.webContents, validated);
  });
  if (window === undefined || window.isDestroyed()) return;
  if (validated.type === "conversation.open_requested") {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
}

function openDesktopMainWindow(): Promise<void> {
  return openMainWindow({
    beginWindowCloseQuit: () => windowCloseController?.beginQuit(),
    conversationEventStreams,
    disposeCurrentIpcHandlers: () => disposeIpcHandlers?.(),
    getMainWindow: () => mainWindow,
    getServices,
    sendConversationRunEvent,
    setDisposeIpcHandlers: (dispose) => {
      disposeIpcHandlers = dispose;
    },
    setMainWindow: (window) => {
      mainWindow = window;
    },
    setWindowCloseController: (controller) => {
      windowCloseController = controller;
    },
    stopOwnedDesktopWork,
    tryGetServices: () => services,
  });
}

function dispatchBackendSendCommand(commandLine: readonly string[]): void {
  if (shutdownPromise !== undefined || stoppingDesktopWork !== undefined) return;
  const command = parseBackendSendCommand(commandLine);
  if (command === undefined || services === undefined) return;
  try {
    console.log(`[backend-command] submitted ${submitBackendSendCommand(command, services.agentRuntime, sendConversationRunEvent)}`);
  } catch (error) {
    reportUnhandledError(error, "backend_command.send_message");
  }
}

if (hasSingleInstanceLock) {
  app.on("second-instance", (_event, commandLine) => {
    if (shutdownPromise !== undefined) return;
    focusMainWindow(mainWindow);
    dispatchBackendSendCommand(commandLine);
  });
}

async function bootstrap(): Promise<void> {
  if (!hasSingleInstanceLock) {
    app.quit();
    return;
  }
  await app.whenReady();
  const appId = getAppUserModelId();
  app.setAppUserModelId(appId);
  if (process.platform === "win32" && !app.isPackaged) {
    const logo = resolveExistingAppIconPath("png");
    if (logo) void registerDevelopmentNotificationBrand(appId, logo)
      .catch((error: unknown) => reportUnhandledError(error, "conversation.notification_brand"));
  }
  services = await initializeServices({
    applicationStorageLocation,
    getMainWindow: () => mainWindow,
    legacyPackageUserDataPath,
    legacyUserDataPath,
    preferredStoragePath,
    reportUnhandledError,
    sendConversationRunEvent,
  });
  archivedConversationCleanupTimer = setInterval(() => {
    const currentServices = services;
    if (currentServices === undefined) return;
    try {
      const cutoff = new Date(
        Date.now() - ARCHIVED_CONVERSATION_RETENTION_DAYS * 24 * 60 * 60 * 1_000,
      ).toISOString();
      void currentServices.conversationDeletion.resumeIncompleteTasks()
        .then(() => currentServices.conversationDeletion.deleteExpiredArchivedConversations(cutoff))
        .catch((error) => {
          console.error("Expired archived conversations could not be deleted.", error);
        });
    } catch (error) {
      console.error("Expired archived conversations could not be deleted.", error);
    }
  }, ARCHIVED_CONVERSATION_CLEANUP_INTERVAL_MS);
  archivedConversationCleanupTimer.unref();

  await openDesktopMainWindow();
  void services.agentServer.start().then(
    pid => console.log(`[agent-server] ready PID=${pid}`),
    () => console.warn("[agent-server] Initial start failed. The next request will try again."),
  );
  const stopMonitor = monitorMainThread(
    unpackedExecutablePath(path.join(__dirname, "diagnostics", "main-thread-monitor-worker.cjs")),
    path.join(app.getPath("userData"), "last-main-stall.json"),
  );
  app.once("will-quit", stopMonitor);
  services.appUpdates.start();
  const checkOnFocus = (): void => services?.appUpdates.checkWhenDue();
  app.on("browser-window-focus", checkOnFocus);
  app.once("will-quit", () => { app.off("browser-window-focus", checkOnFocus); });
  services.scheduledTasks.start();
  services.companions.start();
  dispatchBackendSendCommand(process.argv);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void (async () => {
        await stoppingDesktopWork;
        if (shutdownPromise !== undefined) return;
        await openDesktopMainWindow();
        services?.scheduledTasks.start();
        services?.companions.start();
      })().catch(reportStartupError);
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", (event) => {
    if (shutdownComplete) return;
    windowCloseController?.beginQuit();
    conversationEventStreams.dispose();
    event.preventDefault();
    shutdownPromise ??= shutdownDesktop()
      .catch((error: unknown) => reportUnhandledError(error, "desktop.shutdown"))
      .finally(() => { shutdownComplete = true; app.quit(); });
  });
}

process.on("uncaughtException", (reason) => {
  reportUnhandledError(reason, "process.uncaught_exception");
});
process.on("unhandledRejection", (reason) => {
  reportUnhandledError(reason, "process.unhandled_rejection");
});

void bootstrap().catch(reportStartupError);
