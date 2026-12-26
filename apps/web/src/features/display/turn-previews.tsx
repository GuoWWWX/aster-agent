import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowUpRight, Globe, MonitorPlay, PanelsTopLeft } from "lucide-react";
import { Button } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import type { ControlPreview } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { ConversationDisplayPreview, PreviewPlaceholder } from "./display-workspace.js";
import { revealBrowser } from "./linked-browser.js";
import { resumeDisplay } from "./use-display-frame.js";
import { WINDOW_STOPPED } from "./window-events.js";

export type PreviewTile = ControlPreview & { pending?: boolean };
const names = { computer_use: "副屏桌面", browser_control: "内置浏览器", local_browser_control: "本机浏览器" };
const icons = { computer_use: MonitorPlay, browser_control: PanelsTopLeft, local_browser_control: Globe };
type SurfaceFrame = {
  toolId: string;
  active: boolean;
  image?: string | undefined;
  browserId?: string | undefined;
  stopped?: boolean;
};
export type PreviewFrames = Map<string, SurfaceFrame>;
type Props = { frames?: PreviewFrames; client: AgentClient; conversationId: string; activeRun: string | null; onLayout: () => void };
type SurfaceProps = Props & { preview: PreviewTile };

function PreviewButton({ client, conversationId, preview, ended, image, status, loading }: SurfaceProps & {
  ended?: boolean; loading?: boolean; image?: string | undefined; status?: "connecting" | "disconnected" | "unavailable";
}) {
  const [missing, setMissing] = useState(false);
  const screen = preview.source === "computer_use";
  const Icon = icons[preview.source];
  const label = screen && preview.display === false ? "屏幕控制" : names[preview.source];
  const jump = () => {
    if (!screen && !preview.browserId) { setMissing(true); return; }
    if (screen) useWorkbenchUiStore.getState().setActiveActivity("display");
    else void revealBrowser(client, { conversationId, preview }).catch(() => setMissing(true));
  };
  const hint = screen ? "查看副屏桌面" : "查看对应浏览器标签";
  if (!ended && !image) return <PreviewPlaceholder state={status ?? "connecting"} label={label} icon={Icon}
    hint={preview.error || hint} onClick={jump} missing={missing} />;
  const detail = missing ? "原标签不可用" : screen ? preview.target || label : preview.domain || label;
  return <button type="button" className={ended ? "display-mini control-ended" : "display-mini"} title={hint} onClick={jump}>
    <span className="display-mini-heading"><Icon size={16} /><strong>{label}</strong>
      <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[var(--app-muted-foreground)]">
        <span className={`size-2 rounded-full ${ended ? "bg-current" : "bg-[var(--app-status-success-fg)]"}`} />
        {ended ? "已结束" : screen ? "实时控制中" : "按动作刷新"}
      </span>
      <ArrowUpRight size={16} /></span>
    {image ? <img alt={label + (ended ? "末帧快照" : "画面")} src={image} className="aspect-video w-full bg-black object-contain" />
      : <span className="control-empty flex flex-col items-center justify-center gap-1.5">
        <Icon size={22} />{loading ? "正在读取快照" : "已结束 · 暂无画面"}
      </span>}
    <span className="flex w-full items-center gap-2 whitespace-nowrap px-3 py-1 text-[var(--app-muted-foreground)]">
      <span className="min-w-0 truncate" title={detail}>{detail}</span>
      <span className="ml-auto truncate">{preview.action}</span>
      <time>{new Date(preview.updatedAt).toLocaleTimeString("zh-CN", { hour12: false })}</time>
    </span>
  </button>;
}

function EndedSurface(props: SurfaceProps) {
  const { client, conversationId, preview: { snapshotId, toolId, runId, source } } = props;
  const key = conversationId + ":" + runId + ":" + source;
  const { frames } = props;
  const [{ image, loaded }, setSnapshot] = useState(() => {
    const initial = frames?.get(key);
    return { image: initial?.image, loaded: !!initial?.image && !initial.active && initial.toolId === toolId };
  });
  // The final reply can replace a tool row after stop. Hand off the static result too.
  useLayoutEffect(() => {
    if (!frames || !loaded || !image) return;
    const saved = { toolId, image, active: false };
    frames.set(key, saved);
    return () => { if (frames.get(key) === saved) frames.delete(key); };
  }, [frames, image, loaded, key, toolId]);
  useEffect(() => {
    if (!snapshotId || loaded) return;
    let current = true;
    void client.controlPreview({ action: "snapshot", conversationId, toolId }).then(value => {
      if (current) setSnapshot({ image: value.image, loaded: true });
    }).catch(() => { if (current) setSnapshot({ image: undefined, loaded: true }); });
    return () => { current = false; };
  }, [client, conversationId, snapshotId, toolId, loaded]);
  return <PreviewButton {...props} image={image} loading={!!snapshotId && !loaded} ended />;
}

function LiveSurface(props: SurfaceProps) {
  const { client, conversationId, preview, frames } = props;
  const { toolId, runId, source, pending, browserId, error, display } = preview;
  // A reply may take over a preview from the activity row in the same React commit.
  const key = conversationId + ":" + runId + ":" + source;
  const [frame, setFrame] = useState<SurfaceFrame | null>(() => frames?.get(key) ?? null);
  const stopped = frame?.stopped;
  useLayoutEffect(() => {
    if (!frames || !frame || error || frame.browserId !== browserId) return;
    frames.set(key, frame);
    return () => { if (frames.get(key) === frame) frames.delete(key); };
  }, [frames, key, frame, browserId, error]);

  useLayoutEffect(() => {
    if (stopped) return;
    let current = true;
    const stop = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== runId) return;
      current = false;
      window.removeEventListener(WINDOW_STOPPED, stop);
      setFrame({ toolId, active: false, stopped: true });
    };
    if (source === "computer_use") window.addEventListener(WINDOW_STOPPED, stop);
    if (!pending) {
      void client.controlPreview({ action: "read", conversationId, runId, toolId }).then(value => {
        if (!current) return;
        if (!value.active) window.removeEventListener(WINDOW_STOPPED, stop);
        else if (display && !error) resumeDisplay(client);
        setFrame({ toolId, browserId, active: !!value.active, image: value.active && !error ? value.image : undefined });
      }).catch(() => {
        window.removeEventListener(WINDOW_STOPPED, stop);
        if (current) setFrame({ toolId, active: false });
      });
    }
    return () => { current = false; window.removeEventListener(WINDOW_STOPPED, stop); };
  }, [client, conversationId, runId, toolId, source, pending, browserId, error, display, stopped]);

  const resolved = frame?.toolId === toolId && !pending;
  if (stopped || (resolved && !frame.active)) return <EndedSurface key={toolId} {...props} />;
  if (frame?.active && !error && frame.browserId === browserId) {
    if (preview.display) return <ConversationDisplayPreview agentClient={client} conversationId={conversationId} />;
    if (frame.image) return <PreviewButton {...props} image={frame.image} />;
  }
  const status = preview.display && error?.includes("断开") ? "disconnected"
    : error || resolved ? "unavailable" : "connecting";
  return <PreviewButton {...props} status={status} />;
}

export type TurnPreviewProps = Props & { entries: PreviewTile[] };

export function TurnPreviews(props: TurnPreviewProps) {
  const { entries, activeRun, onLayout } = props;
  const [selection, select] = useState(0);
  const [narrow, setNarrow] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const multi = entries.length > 1;
  const observe = multi && entries.some(entry => entry.runId === activeRun && !entry.ended);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element || !observe) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setNarrow(entry.contentRect.width <= 680); });
    observer.observe(element);
    return () => observer.disconnect();
  }, [observe]);
  const index = Math.min(selection, entries.length - 1);
  const visible = narrow && observe ? entries.slice(index, index + 1) : entries;
  const live = visible.some(entry => entry.runId === activeRun && !entry.ended);
  const wasLive = useRef(false);
  useLayoutEffect(() => {
    if (live || wasLive.current) onLayout();
    wasLive.current = live;
  }, [live, index, onLayout]);
  return <div className="control-turn" ref={container}>
    {multi && <div className="control-tabs">{entries.map((entry, i) =>
      <Button key={entry.source} size="sm" variant={index === i ? "outline" : "ghost"} aria-pressed={index === i}
        onClick={() => select(i)}>{names[entry.source]}</Button>)}</div>}
    <div className="control-grid" data-selected={index} style={{ "--preview-count": visible.length } as CSSProperties}>
      {visible.map(preview => preview.runId === activeRun && !preview.ended
        ? <LiveSurface {...props} preview={preview} key={preview.runId + ":" + preview.source} />
        : <EndedSurface {...props} preview={preview} key={preview.toolId} />)}
    </div>
  </div>;
}
