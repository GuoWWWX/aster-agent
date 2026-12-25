import { setTimeout as delay } from "node:timers/promises";
import type { CdpConnection } from "./cdp-client.js";

export type BrowserWaitContext = {
  conversationId: string;
  update: (host: string, reason: "certificate" | "loading" | "done") => void;
};

type BlockedPage = {
  url: string;
  conversationId: string;
  targetId: string;
  sessionId: string;
  loaderId: string | undefined;
  code: string;
  expires: number;
};

export class CertificateWaitError extends Error {
  constructor(readonly browserId: string, readonly browserCode: string, message: string) {
    super(message);
  }
}

type FrameTree = {
  frameTree?: { frame?: { url?: string; securityOrigin?: string; unreachableUrl?: string; loaderId?: string } };
};

// Keep only tabs opened by this controller and bound to the same connection,
// conversation and exact URL. Never search through the user's other tabs.
export class BrowserCertificateWaits {
  private readonly pages = new Map<string, BlockedPage>();

  clear(sessionId?: string): void {
    if (!sessionId) this.pages.clear();
    else this.pages.delete(sessionId);
  }

  find(conversationId: string, url: string, targetId?: string): BlockedPage | undefined {
    for (const [id, page] of this.pages) {
      if (page.expires <= Date.now()) this.pages.delete(id);
      else if (page.conversationId === conversationId && page.url === url
        && (!targetId || page.targetId === targetId)) return page;
    }
    return;
  }

  remember(page: Omit<BlockedPage, "expires">): BlockedPage {
    const entry = { ...page, expires: Date.now() + 10 * 60_000 };
    if (this.pages.size >= 32) this.pages.delete(this.pages.keys().next().value!);
    this.pages.set(page.sessionId, entry);
    return entry;
  }

  async wait(cdp: CdpConnection, page: BlockedPage, context: BrowserWaitContext, signal?: AbortSignal): Promise<void> {
    const site = new URL(page.url);
    const deadline = Date.now() + 180_000;
    const { sessionId, targetId } = page;
    const failure = (message: string) => new CertificateWaitError("ext:" + targetId, page.code, message);
    let nextNotice = 0;
    let sawWarning = false;
    let candidate: string | undefined;
    try {
      signal?.throwIfAborted();
      await cdp.send("Target.activateTarget", { targetId }, undefined, signal);
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        if (!cdp.isOpen() || this.pages.get(sessionId) !== page) throw failure("原标签页已关闭或连接已断开。");
        if (Date.now() >= nextNotice) {
          context.update(site.host, "certificate");
          nextNotice = Date.now() + 5000;
        }
        const state = await cdp.send<FrameTree>("Page.getFrameTree", undefined, sessionId, signal);
        signal?.throwIfAborted();
        const frame = state.frameTree?.frame;
        const address = URL.parse(frame?.unreachableUrl || frame?.url || "");
        if (address && (address.protocol === "http:" || address.protocol === "https:") && address.origin !== site.origin) {
          throw failure("原标签页已跳转到其他站点，已停止等待。");
        }
        // The address bar can show the destination while the document is still
        // chrome-error://chromewebdata/. Require a new, committed main document.
        if (frame?.unreachableUrl || frame?.url?.startsWith("chrome-error:")) sawWarning = true;
        const ready = (sawWarning || !!page.loaderId) && frame && !frame.unreachableUrl && address?.origin === site.origin
          && frame.securityOrigin === site.origin && frame.loaderId && frame.loaderId !== page.loaderId;
        if (ready && candidate === frame.loaderId) {
          signal?.throwIfAborted();
          if (this.pages.get(sessionId) !== page) throw failure("原标签页已关闭或连接已断开。");
          this.pages.delete(sessionId);
          return;
        }
        candidate = ready ? frame.loaderId : undefined;
        await delay(500, undefined, { signal });
      }
    } catch (error) {
      if (this.pages.get(sessionId) === page) this.pages.delete(sessionId);
      if (signal?.aborted || error instanceof CertificateWaitError) throw error;
      throw failure("无法确认原标签页的状态，请检查标签页和浏览器连接。");
    } finally {
      context.update(site.host, "done");
    }
    throw failure("等待浏览器证书确认超时。请核实网站身份，在原标签页处理后重试。");
  }
}
