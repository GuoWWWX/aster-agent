import type { EventProjector } from "../storage/event-projector.js";
import type { ControlSnapshots } from "../storage/control-snapshots.js";
import { controlPreviewSchema, type DisplayFrame, type ControlPreview, type ControlPreviewRequest, type ControlPreviewResult,
  type ConversationToolItem, type ManagedBrowserSnapshot } from "@agent/protocol";
import type { ToolExecutionResult } from "../tools/tool-execution-result.js";
import type { DesktopComputerControlPort } from "./computer-control-port.js";
import type { AgentDatabase } from "../storage/agent-database.js";
import type { ExternalBrowserController } from "../windows/external-browser/external-browser-controller.js";
import type { ManagedBrowserController } from "../windows/managed-browser-controller.js";

type Live = { conversationId: string; signal: AbortSignal; info: ControlPreview; image?: string };
type Ports = {
  snapshots?: ControlSnapshots;
  timeline?: Pick<EventProjector, "listTimelinePageAsync">;
  releaseDisplayFeed?: () => void;
  computer: Pick<DesktopComputerControlPort, "getStatus" | "peekLiveFrame" | "windowParticipant" | "stopWindowRun">;
  browser: Pick<ManagedBrowserController, "getSession" | "capture">;
  reveal: (conversationId: string, browserId: string, signal: AbortSignal) => Promise<void>;
  local: Pick<ExternalBrowserController, "linkedPage" | "captureLinkedPage">;
  history: Pick<AgentDatabase, "getTimelineItem" | "windowHistory">;
};

function fields(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") return value as Record<string, unknown>;
  } catch { /* a rejected operation may have plain text */ }
  return {};
}
function text(value: unknown) { return typeof value === "string" ? value : ""; }
function host(url: string) {
  try { return new URL(url).hostname.slice(0, 255); } catch { return ""; }
}
function key(info: ControlPreview) { return info.runId + ":" + info.source; }

async function captureManaged(browser: Ports["browser"], browserId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => reject(new Error("Preview capture timed out")), 6000);
  try { return await Promise.race([browser.capture({ sessionId: browserId }), promise]); }
  finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

/** Live captures stay separate from the compact, per-run history image. */
export class ControlPreviews {
  private readonly latest = new Map<string, Live>();
  public constructor(private readonly ports: Ports) {}

  public rememberDisplay(frame: NonNullable<DisplayFrame>) {
    if (!this.ports.snapshots || !frame.conversationIds.length) return;
    const jpeg = frame.jpeg ?? (frame.image ? Buffer.from(frame.image.split(",")[1]!, "base64") : undefined);
    if (!jpeg) return;
    for (const item of this.latest.values()) {
      if (item.info.display && frame.conversationIds.includes(item.conversationId) && this.active(item)) {
        this.ports.snapshots.remember(item.conversationId, item.info, jpeg);
      }
    }
  }

  public finish(runId: string) {
    this.ports.snapshots?.finish(runId);
    for (const [id, item] of this.latest) if (item.info.runId === runId) this.latest.delete(id);
  }

  public async completed(tool: ConversationToolItem, result: ToolExecutionResult, signal: AbortSignal): Promise<ControlPreview | undefined> {
    const source = tool.name;
    if (signal.aborted || (source !== "computer_use" && source !== "browser_control" && source !== "local_browser_control")) return;
    const args = fields(tool.arguments);
    const action = text(args.action).slice(0, 64);
    if (!action || ["status", "list", "displays", "clear_annotations"].includes(action)) return;
    const info: ControlPreview = { runId: tool.runId, toolId: tool.id, source, action, updatedAt: new Date().toISOString() };
    const id = key(info);
    const previous = this.latest.get(id)?.info;
    if (this.ports.snapshots) info.snapshotId = info.runId;
    const response = fields(result.content);
    const value = response.value && typeof response.value === "object" ? response.value as Record<string, unknown> : {};
    const live: Live = { info, signal, conversationId: tool.conversationId };
    const attachment = result.modelAttachments?.find(part => part.kind === "image" && part.source === (source === "computer_use" ? "computer" : "browser"));
    if (result.isError) info.error = typeof response.error === "string" ? response.error.slice(0, 240) : "操作失败，请检查目标窗口和权限。";
    if (response.code === "CAPTURE_UNAVAILABLE" || response.code === "WINDOW_UNAVAILABLE") info.error = "当前窗口不可截图，请检查是否最小化或受限。";
    if (source === "computer_use") {
      const participant = this.ports.computer.windowParticipant?.(signal);
      const status = this.ports.computer.getStatus();
      if (action === "stop" && previous?.error) info.error = previous.error;
      info.mode = status.workspaceMode ?? previous?.mode ?? "shared";
      info.display = Boolean(status.virtualDisplay?.active && info.mode !== "shared");
      info.target = (participant?.target || previous?.target || text(args.applicationName) || "桌面控制").slice(0, 160);
      if (participant?.conversationId !== tool.conversationId || !status.running) {
        info.ended = true;
        this.latest.delete(id);
      } else {
        this.latest.set(id, live);
        if (!result.isError && !info.display) {
          if (attachment?.kind === "image" && attachment.data) {
            this.setImage(live, { data: attachment.data, mimeType: attachment.mimeType });
          } else if (args.windowId && args.screenshotAfter === undefined) {
            // Reuse the authorized window feed without consuming the model's observation.
            const shot = await this.ports.computer.peekLiveFrame?.(signal);
            if (shot && shot.windowId === args.windowId && typeof shot.value.data === "string"
              && this.latest.get(id) === live && this.active(live)) {
              this.setImage(live, { data: shot.value.data, mimeType: "image/png" });
            }
          }
        }
      }
    } else {
      const batchClosed = Array.isArray(value.closedBrowserIds);
      if (batchClosed && (!previous?.browserId || !(value.closedBrowserIds as unknown[]).includes(previous.browserId))) return;
      const browserId = batchClosed ? previous?.browserId : value.browserId ?? args.browserId;
      if (typeof browserId !== "string" || browserId.length > 256) return;
      info.browserId = browserId;
      info.domain = host(text(value.url ?? args.url)) || (previous?.browserId === browserId ? previous.domain : "") || "";
      if (batchClosed || value.closed === true) {
        info.ended = true;
        this.latest.delete(id);
      } else {
        this.latest.set(id, live);
        // Only successful actions on the plugin-validated target may capture pixels.
        if (!result.isError && response.ok === true && value.browserId === browserId) {
          if (attachment?.kind === "image" && attachment.data) this.setImage(live, { data: attachment.data, mimeType: attachment.mimeType });
          try {
            const external = source === "local_browser_control";
            const deadline = external ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : signal;
            const url = text(value.url) || (external ? await this.ports.local.linkedPage(browserId, false, deadline)
              : this.ports.browser.getSession({ sessionId: browserId }).url);
            info.domain = host(url) || info.domain;
            if (!attachment && !signal.aborted) {
              const shot = external ? await this.ports.local.captureLinkedPage(browserId, deadline)
                : await captureManaged(this.ports.browser, browserId, signal);
              if (this.latest.get(id) === live && !signal.aborted) this.setImage(live, shot);
            }
          } catch { if (!live.image) info.error = "当前页面不可截图"; }
        }
      }
    }
    if (signal.aborted && this.latest.get(id) === live) this.latest.delete(id);
    if (info.ended) this.ports.snapshots?.finish(info.runId, source);
    return controlPreviewSchema.parse(info);
  }

  private setImage(item: Live, shot: Pick<ManagedBrowserSnapshot, "data"> & { mimeType: string }) {
    if (shot.data.length < 15_999_950 && ["image/jpeg", "image/png"].includes(shot.mimeType)) {
      // Keep stop/ownership records for every active run, evict only older preview pixels.
      let bytes = shot.data.length + 32;
      for (const other of this.latest.values()) {
        if (other.image && key(other.info) !== key(item.info)) bytes += other.image.length;
      }
      for (const other of this.latest.values()) {
        if (bytes <= 32 * 1024 * 1024) break;
        if (!other.image || key(other.info) === key(item.info)) continue;
        bytes -= other.image.length;
        delete other.image;
      }
      this.ports.snapshots?.remember(item.conversationId, item.info, Buffer.from(shot.data, "base64"));
      item.image = "data:" + shot.mimeType + ";base64," + shot.data;
    }
  }

  private active(item: Live) {
    return !item.signal.aborted && (item.info.source !== "computer_use"
      || this.ports.computer.windowParticipant?.(item.signal)?.conversationId === item.conversationId);
  }

  private async recordedTool(conversationId: string, toolId: string) {
    // Cold conversations can have a complete journal and no materialized SQL timeline.
    const cached = this.ports.history.getTimelineItem(conversationId, toolId);
    if (cached?.kind === "tool" && cached.controlPreview) return cached;
    const page = await this.ports.timeline?.listTimelinePageAsync({ conversationId, aroundItemId: toolId, limit: 1 })
      .catch(() => undefined);
    return page?.items.find(item => item.id === toolId);
  }

  public async request(input: ControlPreviewRequest): Promise<ControlPreviewResult> {
    if (input.action === "release_display_feed") {
      this.ports.releaseDisplayFeed?.();
      return {};
    }
    const { conversationId } = input;
    if (input.action === "snapshot") {
      const tool = await this.recordedTool(conversationId, input.toolId);
      if (tool?.kind !== "tool" || tool.id !== input.toolId || tool.conversationId !== conversationId
        || !tool.controlPreview?.snapshotId || tool.controlPreview.source !== tool.name
        || tool.controlPreview.toolId !== tool.id || tool.controlPreview.runId !== tool.runId) return {};
      const image = await this.ports.snapshots?.read(conversationId, tool.controlPreview);
      return image ? { image } : {};
    }
    if (input.action === "locate") {
      const tool = await this.recordedTool(conversationId, input.toolId);
      if (tool?.kind !== "tool" || tool.conversationId !== conversationId || tool.status !== "completed"
        || !tool.controlPreview?.browserId || tool.controlPreview.toolId !== tool.id || tool.controlPreview.runId !== tool.runId
        || tool.controlPreview.source !== tool.name) throw new Error("没有可定位的关联标签。");
      const browserId = tool.controlPreview.browserId;
      if (tool.name === "browser_control") await this.ports.reveal(conversationId, browserId, AbortSignal.timeout(5000));
      else if (tool.name === "local_browser_control" && browserId.startsWith("ext:")) await this.ports.local.linkedPage(browserId, true);
      else throw new Error("原标签不可用。");
      return {};
    }
    const items = [...this.latest.values()].filter(item => item.conversationId === conversationId && this.active(item));
    if (input.action === "windows") {
      const windows = items.filter(item => item.info.source === "computer_use").map(item => item.info);
      if (input.history) {
        const seen = new Set(windows.map(info => info.runId));
        for (const old of this.ports.history.windowHistory(conversationId)) {
          if (seen.has(old.runId)) continue;
          seen.add(old.runId);
          windows.push({ ...old, ended: true });
        }
      }
      return { windows };
    }
    if (input.action === "stop") {
      const item = items.find(entry => entry.info.source === "computer_use" && entry.info.runId === input.runId);
      if (!item || !this.ports.computer.stopWindowRun) throw new Error("该轮窗口控制已结束。");
      this.ports.snapshots?.finish(item.info.runId, item.info.source);
      this.latest.delete(key(item.info));
      await this.ports.computer.stopWindowRun(item.signal);
      return {};
    }
    const entry = items.find(item => item.info.runId === input.runId && item.info.toolId === input.toolId);
    return entry ? { active: true, ...(entry.image ? { image: entry.image } : {}) } : { active: false };
  }
}
