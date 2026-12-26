import { useEffect } from "react";
import { Activity, ArrowUpRight, Image, ImageOff, MonitorPlay, MousePointer2, Plug, Settings2, Square, Undo2, Unplug, Users, type LucideIcon } from "lucide-react";
import type { AgentClient } from "@agent/client";
import type { DisplayFrame } from "@agent/protocol";
import { Button, IconButton, Spinner } from "@agent/ui";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { BackgroundPrograms } from "../chat/tools/background-programs.js";
import { useDisplayControls } from "./use-display-controls.js";
import { useDisplayFrame } from "./use-display-frame.js";
import "./display-workspace.css";

function Screen({ frame, mini = false, conversationId }: { frame: NonNullable<DisplayFrame>; mini?: boolean; conversationId?: string }) {
  return (
    <div className="display-stage">
      <div className="display-image" style={{ aspectRatio: frame.width / frame.height, width: `min(100cqw, ${100 * frame.width / frame.height}cqh)` }}>
        {frame.image ? <img alt="副屏实时画面" draggable={false} src={frame.image} /> : null}
        {frame.image && frame.cursors.map(({ color, label, x, y, conversationId: owner }, index) => x === undefined || y === undefined ? null : (
          <span key={index} className="display-pointer" style={{ left: `${x * 100}%`, top: `${y * 100}%`, color, opacity: mini && owner && owner !== conversationId ? 0.62 : 1 }}>
            <MousePointer2 aria-hidden="true" size={mini ? 15 : 18} fill="currentColor" />
            <span style={{ borderLeftColor: color, right: x > 0.65 ? 0 : undefined, top: y > 0.7 ? undefined : "100%", bottom: y > 0.7 ? "100%" : undefined }}>{label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

type Props = { agentClient: AgentClient };

const emptyStates = {
  connecting: { icon: Spinner, status: "连接中", title: "正在连接副屏…", detail: "" },
  loading: { icon: Spinner, status: "连接中", title: "已连接，等待画面…", detail: "" },
  disconnected: { icon: Unplug, status: "已断开", title: "副屏已断开", detail: "请检查副屏连接" },
  unavailable: { icon: ImageOff, status: "不可截图", title: "当前窗口不可截图", detail: "请检查窗口是否最小化或受限" },
};

export function PreviewPlaceholder({ state, icon: Icon, label, hint, onClick, missing }: {
  state: keyof typeof emptyStates; icon: LucideIcon; label: string; hint: string; onClick: () => void; missing?: boolean;
}) {
  const { icon: StateIcon, status, title, detail } = emptyStates[state];
  const connecting = state === "connecting" || state === "loading";
  const message = connecting && label !== "副屏桌面" ? "正在连接" + label + "…" : title;
  return <button type="button" className="display-mini" title={hint} onClick={onClick}>
    <span className="display-mini-heading whitespace-nowrap">
      <Icon size={16} /><strong>{label}</strong>
      <span className="ml-auto inline-flex items-center gap-1 text-[var(--app-status-warning-fg)]">
        <span className={`size-2 shrink-0 rounded-full bg-current${connecting ? " control-connecting" : ""}`} />{status}
      </span>
      <ArrowUpRight size={16} />
    </span>
    <span className="control-empty flex flex-col items-center justify-center gap-1.5 px-3 text-center">
      <StateIcon size={22} />
      <strong className="text-white">{message}</strong>
      {(missing || detail) && <span>{missing ? "原标签不可用" : detail}</span>}
    </span>
  </button>;
}

export function ConversationDisplayPreview({ agentClient, conversationId, onLayout }: Props & {
  conversationId: string;
  onLayout?: () => void;
}) {
  const frame = useDisplayFrame(agentClient, conversationId);
  const visible = Boolean(frame);
  useEffect(() => { onLayout?.(); }, [visible, onLayout]);
  const open = () => useWorkbenchUiStore.getState().setActiveActivity("display");
  if (!frame?.image || frame.unavailable) return <PreviewPlaceholder icon={MonitorPlay} label="副屏桌面"
    state={frame === null ? "disconnected" : frame?.unavailable ? "unavailable" : frame ? "loading" : "connecting"}
    hint="查看副屏桌面" onClick={open} />;
  const watching = frame.conversationIds.length;
  return (
    <button type="button" className="display-mini" aria-label="查看副屏桌面"
      onClick={open}>
      <span className="display-mini-heading">
        <MonitorPlay aria-hidden="true" size={16} className="shrink-0" />
        <span className="truncate font-medium">副屏桌面</span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[var(--app-muted-foreground)]">
          <span className="size-2 rounded-full bg-[var(--app-status-success-fg)]" />实时控制中
        </span>
        <ArrowUpRight aria-hidden="true" size={16} className="shrink-0" />
      </span>
      <Screen frame={frame} mini conversationId={conversationId} />
      <span className="flex w-full items-center gap-2 px-3 py-1 text-[var(--app-muted-foreground)]">
        <span className="mr-auto shrink-0">{watching} 个对话共用</span>
        {frame.cursors.slice(0, 2).map((cursor, i) => <span key={i} className="inline-flex min-w-0 items-center gap-1">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: cursor.color }} />
          <span className="truncate">{cursor.conversationId === conversationId ? "本对话" : cursor.label}</span>
        </span>)}
      </span>
    </button>
  );
}

function openSettings() {
  const store = useWorkbenchUiStore.getState();
  store.setSettingsSection("computer-use");
  store.setSettings();
}

const modeLabels = { virtual_display: "虚拟副屏", shared: "共享主屏", background: "智能后台" };
type Controls = ReturnType<typeof useDisplayControls>;

function displayMode({ config, status }: Controls) {
  if (!config?.enabled || status?.supported === false || config.workspaceMode === "shared") return "settings";
  if (config.workspaceMode === "background") return "waiting";
  const display = status?.virtualDisplay;
  return display && !display.secondaryMonitorAvailable && !display.driverInstalled ? "settings" : "connect";
}

function DisplayEmptyView({ controls, loading, connected, unavailable }: {
  controls: Controls; loading: boolean; connected: boolean; unavailable: boolean;
}) {
  const { busy, config, status, perform } = controls;
  const display = status?.virtualDisplay;
  const mode = displayMode(controls);
  const message = busy === "disconnect" ? "正在断开副屏…"
    : connected ? "副屏已连接，正在加载画面…" : "正在连接副屏画面…";
  const detail = !config ? "无法读取电脑控制设置。"
    : !config.enabled || config.workspaceMode === "shared" ? "请先启用电脑控制并选择虚拟副屏模式。"
    : mode === "waiting" ? "后台任务需要副屏时，画面会自动出现在这里。"
    : mode === "connect" ? "可供多个对话共用，任务结束后保持连接。"
    : status?.supported === false ? "当前设备暂不支持副屏。" : "请安装虚拟副屏驱动或连接扩展屏。";
  return <div className="display-stage">
    <div className="display-empty">
      {unavailable ? <><ImageOff size={28} /><strong>当前窗口不可截图</strong></>
        : loading || connected ? <div role="status" className="flex flex-col items-center gap-3">
          <Spinner size={26} className="text-[var(--app-accent)]" />{message}
        </div> : <>
          <span className="display-empty-icon"><MonitorPlay size={28} /></span>
          <strong>{mode === "waiting" ? "等待后台任务" : "副屏未连接"}</strong>
          <p>{detail}</p>
          <div className="display-chips">
            {config && <span>{modeLabels[config.workspaceMode]}</span>}
            {display && <span>{display.secondaryMonitorAvailable ? "已检测到扩展屏" : display.driverInstalled ? "驱动已就绪" : "驱动未就绪"}</span>}
            {config && config.workspaceMode !== "shared" && <span>{config.virtualDisplayResolution.replace("x", " × ")}</span>}
          </div>
          {mode === "connect"
            ? <Button size="sm" disabled={!!busy} onClick={() => void perform("connect")}><Plug size={16} />连接副屏</Button>
            : <Button size="sm" variant="outline" onClick={openSettings}><Settings2 size={16} />电脑控制设置</Button>}
        </>}
    </div>
  </div>;
}

function DisplayFooter({ frame, controls }: { frame: DisplayFrame | undefined; controls: Controls }) {
  const { config, status } = controls;
  const display = status?.virtualDisplay;
  if (!frame) return <footer>
    {config ? <>
      <span>{modeLabels[config.workspaceMode]}</span>
      {config.workspaceMode !== "shared" && <>
        <span>默认 {config.virtualDisplayResolution.replace("x", " × ")}</span>
        <span>{config.autoReturnWindowsOnStop ? "停止后自动拉回" : "停止后手动拉回"}</span>
      </>}
    </> : <span>{config === null ? "设置不可用" : "正在读取配置…"}</span>}
    <Button className="ml-auto" variant="ghost" size="sm" onClick={openSettings}><Settings2 size={16} />电脑控制设置</Button>
  </footer>;
  return <footer>
    <span className="display-status" data-connected="true">已连接</span>
    <span className="inline-flex items-center gap-1.5"><Users size={16} />{frame.conversationIds.length} 个对话参与</span>
    {display?.active && <span>{display.relocatedWindowCount} 个窗口在副屏</span>}
    <div className="display-legend flex min-w-0 items-center gap-2">
      {frame.cursors.length === 0 ? "暂无活动指针" : frame.cursors.map((cursor, index) => (
        <span key={index} className="inline-flex min-w-0 items-center gap-1" title={cursor.label}>
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: cursor.color }} />
          <span className="truncate">{cursor.label}</span>
        </span>
      ))}
    </div>
    <span className="ml-auto inline-flex items-center gap-1.5">
      {frame.unavailable ? "不可截图" : !frame.image ? "等待画面" : frame.thumbnail
        ? <><Image size={16} />缩略图</> : <><Activity size={16} />实时流</>}
    </span>
  </footer>;
}

export function DisplayWorkspace({ agentClient, conversationId }: Props & { conversationId?: string | undefined }) {
  const frame = useDisplayFrame(agentClient, null);
  const controls = useDisplayControls(agentClient, !!frame);
  const { busy, error, config, status, perform } = controls;
  const loading = frame === undefined || (!frame && config === undefined) || busy === "connect" || busy === "disconnect";
  const display = status?.virtualDisplay;
  const source = display?.source === "secondary_monitor" ? "扩展副屏" : display?.backendLabel || "虚拟副屏";
  const state = frame ? "已连接" : loading ? (busy === "disconnect" ? "断开中" : "连接中")
    : ({ waiting: "等待任务", settings: "待配置", connect: "未连接" })[displayMode(controls)];
  return (
    <section className="display-workspace" aria-label="副屏桌面">
      <header>
        <span className="inline-flex shrink-0 items-center gap-2"><MonitorPlay size={16} /><strong>副屏桌面</strong></span>
        <span className="display-status" data-connected={!!frame} data-loading={loading && !frame}>{state}</span>
        {frame && <span className="display-spec">
          {display?.active && display.source && <span className="truncate" title={source}>{source}</span>}
          <span>{frame.width} × {frame.height}</span>
        </span>}
        <div className="display-actions">
          {frame && <>
            {conversationId && <BackgroundPrograms key={conversationId} agentClient={agentClient} conversationId={conversationId} />}
            <IconButton label="拉回窗口" size="toolbar" variant="quiet" disabled={!!busy || !display?.active || !display.relocatedWindowCount}
              onClick={() => void perform("return")}><Undo2 size={16} /></IconButton>
          </>}
          <IconButton label="电脑控制设置" size="toolbar" variant="quiet" onClick={openSettings}><Settings2 size={16} /></IconButton>
          {frame && <IconButton label="断开副屏并停止所有对话的电脑控制" size="toolbar" variant="quiet" disabled={!!busy}
            onClick={() => void perform("disconnect")}><Square size={16} fill="currentColor" /></IconButton>}
        </div>
      </header>
      {error && <div role="alert" className="px-3 py-1">{error}</div>}
      {frame?.image && !frame.unavailable ? <Screen frame={frame} />
        : <DisplayEmptyView controls={controls} loading={loading} connected={!!frame} unavailable={!!frame?.unavailable} />}
      <DisplayFooter frame={frame} controls={controls} />
    </section>
  );
}
