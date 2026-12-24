import { useEffect, useState } from "react";
import { ArrowUpRight, MonitorPlay, MousePointer2, PictureInPicture2, Square } from "lucide-react";
import type { AgentClient } from "@agent/client";
import type { DisplayFrame } from "@agent/protocol";
import { Button, IconButton } from "@agent/ui";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { useDisplayFrame } from "./use-display-frame.js";
import "./display-workspace.css";

function Screen({ frame, mini = false }: { frame: NonNullable<DisplayFrame>; mini?: boolean }) {
  return (
    <div className="display-stage">
      <div className="display-image" style={{ aspectRatio: frame.width / frame.height, width: `min(100cqw, ${100 * frame.width / frame.height}cqh)` }}>
        {frame.image ? <img alt="副屏实时画面" draggable={false} src={frame.image} /> : null}
        {frame.image && frame.cursors.map(({ color, label, x, y }, index) => x === undefined || y === undefined ? null : (
          <span key={index} className="display-pointer" style={{ left: `${x * 100}%`, top: `${y * 100}%`, color }}>
            <MousePointer2 aria-hidden="true" size={mini ? 10 : 18} fill="currentColor" />
            {!mini && <span style={{ borderLeftColor: color, right: x > 0.65 ? 0 : undefined, top: y > 0.7 ? undefined : "100%", bottom: y > 0.7 ? "100%" : undefined }}>{label}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

type Props = { agentClient: AgentClient };

export function ConversationDisplayPreview({ agentClient, conversationId, onLayout }: Props & {
  conversationId: string;
  onLayout?: () => void;
}) {
  const frame = useDisplayFrame(agentClient, conversationId);
  const visible = Boolean(frame);
  useEffect(() => { onLayout?.(); }, [visible, onLayout]);
  if (!frame) return null;
  const watching = frame.conversationIds.length;
  return (
    <button type="button" className="display-mini" aria-label="查看副屏桌面"
      onClick={() => useWorkbenchUiStore.getState().setActiveActivity("display")}>
      <span className="display-mini-heading">
        <MonitorPlay aria-hidden="true" size={16} className="shrink-0" />
        <span className="truncate font-medium">副屏桌面</span>
        <span className="ml-auto truncate text-[var(--app-muted-foreground)]">
          {!frame.image ? "等待画面" : watching === 0 ? "已连接" : watching === 1 ? "正在操作" : String(watching) + " 个对话参与"}
        </span>
        <ArrowUpRight aria-hidden="true" size={16} className="shrink-0" />
      </span>
      <Screen frame={frame} mini />
    </button>
  );
}

function Disconnected({ agentClient }: Props) {
  const [mode, setMode] = useState<"checking" | "connect" | "waiting" | "settings">("checking");
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void agentClient.getComputerUseConfiguration().then((config) => {
      if (!current) return;
      if (!config.enabled) setMode("settings");
      else if (config.workspaceMode === "virtual_display") setMode("connect");
      else setMode(config.workspaceMode === "background" ? "waiting" : "settings");
    }).catch(() => { if (current) setMode("settings"); });
    return () => { current = false; };
  }, [agentClient]);
  const connect = async () => {
    setMode("checking");
    setError("");
    try {
      const status = await agentClient.startComputerUse();
      if (status.virtualDisplay?.active) return;
      setError("副屏未连接，请检查电脑控制设置。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "连接失败，请检查副屏驱动。");
    }
    setMode("connect");
  };
  return (
    <div className="m-auto grid max-w-sm justify-items-center gap-3 p-4 text-center">
      <MonitorPlay size={32} className="text-[var(--app-muted-foreground)]" />
      <strong>{mode === "checking" ? "正在连接…" : mode === "waiting" ? "等待后台任务" : "副屏未连接"}</strong>
      <p className="text-[var(--app-muted-foreground)]">{error || (mode === "waiting" ? "后台任务需要副屏时，画面会自动出现在这里。"
        : mode === "settings" ? "请先启用电脑控制并选择虚拟副屏模式。" : mode === "connect" ? "提前连接，多个对话可共用。任务结束后保持连接。" : "")}</p>
      {mode !== "checking" && <div className="flex flex-wrap justify-center gap-2">
        {mode === "connect" && <Button size="sm" onClick={() => void connect()}>连接副屏</Button>}
        <Button size="sm" variant="outline" onClick={() => {
          const store = useWorkbenchUiStore.getState();
          store.setSettingsSection("computer-use");
          store.setSettings();
        }}>电脑控制设置</Button>
      </div>}
    </div>
  );
}

export function DisplayWorkspace({ agentClient }: Props) {
  const frame = useDisplayFrame(agentClient, null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const perform = async (stop: boolean) => {
    setBusy(true);
    setError("");
    try {
      if (stop) await agentClient.stopComputerUse();
      else await agentClient.openComputerUsePreview();
    } catch {
      setError(stop ? "停止控制失败" : "无法打开小窗");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="display-workspace" aria-label="副屏桌面">
      <header>
        <MonitorPlay aria-hidden="true" size={16} className="shrink-0" />
        <strong className="truncate">副屏桌面</strong>
        {frame && <>
          <span className="mr-auto truncate text-[var(--app-muted-foreground)]">{frame.width} × {frame.height}</span>
          <IconButton label="弹出预览小窗" size="toolbar" variant="quiet" disabled={busy || !frame.image} onClick={() => void perform(false)}>
            <PictureInPicture2 size={16} />
          </IconButton>
          <IconButton label="断开副屏并停止所有对话的电脑控制" size="toolbar" variant="quiet" disabled={busy} onClick={() => void perform(true)}>
            <Square size={16} fill="currentColor" />
          </IconButton>
        </>}
      </header>
      {error && <div role="alert">{error}</div>}
      {frame === undefined ? null : !frame ? <Disconnected agentClient={agentClient} /> : <>
        {frame.image ? <Screen frame={frame} /> : <span className="m-auto">副屏已连接，等待可用画面</span>}
        <footer>
          <span className="shrink-0">已连接</span>
          {frame.cursors.map(({ color, label }, index) => (
            <span className="inline-flex min-w-0 items-center gap-1" key={index}>
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <span className="truncate">{label}</span>
            </span>
          ))}
        </footer>
      </>}
    </section>
  );
}
