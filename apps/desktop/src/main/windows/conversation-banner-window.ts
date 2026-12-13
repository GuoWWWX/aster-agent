import path from "node:path";
import { existsSync } from "node:fs";
import { BrowserWindow, nativeImage, screen } from "electron";
import { BANNER_DATA, BANNER_EVENT, type BannerEvent, type NotificationBanner } from "../../shared/notification-banner.js";
import { resolveExistingAppIconPath } from "./app-icon.js";
import { notificationBannerHtml } from "./notification-banner-html.js";
import { WindowsNotificationHistory } from "./windows-notification-history.js";

export type BannerJob = {
  data: Omit<NotificationBanner, "theme" | "logo">;
  xml: string;
  fallback: () => void;
  open: () => void;
  act: (index: number) => void;
  reply: (text: string) => void;
  dismiss: () => void;
};

export type BannerHost = {
  show(job: BannerJob): void;
  remove(id: string): void;
  dispose(): void;
};

export function bannerBounds(area: Electron.Rectangle, height: number): Electron.Rectangle {
  const width = Math.max(1, Math.min(378, area.width - 12));
  const boundedHeight = Math.max(1, Math.min(360, Math.ceil(height), area.height - 12));
  return {
    x: area.x + area.width - width - 6,
    y: area.y + area.height - boundedHeight - 6,
    width, height: boundedHeight,
  };
}

/** One non-activating window per burst. Waiting notices never replace an active reply. */
export class ConversationBannerWindow implements BannerHost {
  private readonly stored = new Set<string>();
  private readonly queue = new Map<string, BannerJob>();
  private active?: BannerJob | undefined;
  private window?: BrowserWindow | undefined;
  private ready = false;
  private disposed = false;
  private timer?: NodeJS.Timeout | undefined;
  private readonly preload = path.resolve(__dirname, "../preload/notification-banner.cjs");
  private logo = "";

  public constructor(
    private readonly owner: BrowserWindow,
    private readonly theme: () => NotificationBanner["theme"],
    private readonly history: Pick<WindowsNotificationHistory, "store" | "remove" | "dispose">,
  ) {}

  public show(job: BannerJob): void {
    if (this.disposed) return;
    if (!existsSync(this.preload)) { job.fallback(); return; }
    const { id } = job.data;
    this.stored.add(id);
    void this.history.store(id, job.xml).then(result => {
      if (this.disposed || !this.stored.has(id)) return;
      if (result === "quiet") return;
      if (result === "disabled") { job.dismiss(); return; }
      if (result !== "banner") {
        this.stored.delete(id);
        job.fallback();
        return;
      }
      this.queue.set(id, job);
      this.advance();
    });
  }

  public remove(id: string): void {
    if (this.stored.delete(id)) this.history.remove(id);
    this.queue.delete(id);
    if (this.active?.data.id === id) this.finish();
  }

  public dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.queue.clear();
    this.active = undefined;
    this.stored.clear();
    this.destroyWindow();
    this.history.dispose();
  }

  private area(): Electron.Rectangle {
    return screen.getDisplayMatching(this.owner.getNormalBounds()).workArea;
  }

  private advance(): void {
    if (this.disposed || this.active || this.owner.isDestroyed()) return;
    const job = this.queue.values().next().value;
    if (!job) return;
    this.queue.delete(job.data.id);
    this.active = job;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.failWindow(), 4500);
    try {
      if (!this.window || this.window.isDestroyed()) this.createWindow();
      else this.render();
    } catch {
      this.failWindow();
    }
  }

  private finish(): void {
    this.active = undefined;
    clearTimeout(this.timer);
    if (this.window && !this.window.isDestroyed()) {
      this.window.hide();
      if (this.ready) this.window.webContents.send(BANNER_DATA, null);
    }
    if (this.disposed) return;
    this.timer = setTimeout(() => this.destroyWindow(), 20_000);
    this.advance();
  }

  private render(): void {
    if (!this.active || !this.ready || !this.window || this.window.isDestroyed()) return;
    const size = bannerBounds(this.area(), 160);
    this.window.setBounds(size);
    const data: NotificationBanner = { ...this.active.data, theme: this.theme(), logo: this.logo };
    this.window.webContents.send(BANNER_DATA, data);
  }

  private createWindow(): void {
    const icon = resolveExistingAppIconPath("png");
    if (icon) this.logo = nativeImage.createFromPath(icon).resize({ width: 48, height: 48 }).toDataURL();
    const win = new BrowserWindow({
      ...bannerBounds(this.area(), 160), title: "Aster", frame: false, transparent: true, show: false,
      focusable: true, skipTaskbar: true, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, alwaysOnTop: true, hasShadow: false, backgroundColor: "#00000000",
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false,
        preload: this.preload,
      },
    });
    this.window = win;
    this.ready = false;
    const fail = (): void => { if (this.window === win) this.failWindow(); };
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.webContents.on("ipc-message", (event, channel, raw: unknown) => {
      if (this.window !== win || channel !== BANNER_EVENT || event.senderFrame !== win.webContents.mainFrame) return;
      if (!raw || typeof raw !== "object" || !("id" in raw) || !("type" in raw)) return;
      this.receive(raw as BannerEvent, win);
    });
    win.webContents.on("render-process-gone", fail);
    win.webContents.on("preload-error", fail);
    win.on("closed", fail);
    win.webContents.once("did-finish-load", () => {
      if (this.window !== win) return;
      this.ready = true;
      this.render();
    });
    void win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(notificationBannerHtml)).catch(fail);
  }

  private receive(message: BannerEvent, win: BrowserWindow): void {
    const job = this.active;
    if (!job || this.disposed || job.data.id !== message.id) return;
    switch (message.type) {
      case "ready":
        if (!Number.isFinite(message.height) || message.height <= 0) return;
        clearTimeout(this.timer);
        win.setBounds(bannerBounds(this.area(), message.height));
        win.showInactive();
        break;
      case "timeout": this.finish(); break;
      case "dismiss": job.dismiss(); break;
      case "open": job.open(); break;
      case "choice":
        if (Number.isInteger(message.index) && message.index >= 0 && message.index < job.data.options.length) job.act(message.index);
        break;
      case "reply":
        if (job.data.reply && typeof message.text === "string" && message.text.trim() && message.text.length <= 8000) job.reply(message.text);
        break;
    }
  }

  private destroyWindow(): void {
    const win = this.window;
    this.window = undefined;
    this.ready = false;
    if (win && !win.isDestroyed()) win.destroy();
  }

  private failWindow(): void {
    const job = this.active;
    this.destroyWindow();
    if (job) {
      this.remove(job.data.id);
      job.fallback();
    }
  }
}
