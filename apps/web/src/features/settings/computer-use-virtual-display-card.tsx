import type { ReactElement } from "react";
import { Download, Monitor, MonitorPlay, Plug, RefreshCw, Undo2, Unplug } from "lucide-react";
import type {
  ComputerUseConfiguration,
  ComputerUseStatus,
} from "@agent/protocol";
import {
  Button, IconButton, Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";
import { SettingsConfigurationGroup } from "./components/settings-configuration-card.js";

function formatVirtualDisplaySummary(status: ComputerUseStatus | null): string {
  const vd = status?.virtualDisplay;
  if (vd === undefined) {
    return "尚未检测到副屏状态，请点击“重新检测”。";
  }
  if (vd.active) {
    const sourceLabel = vd.source === "secondary_monitor"
      ? "物理/扩展副屏"
      : (vd.backendLabel ?? "虚拟副屏");
    const sizeText = vd.width !== null && vd.height !== null ? `${String(vd.width)}×${String(vd.height)} · ` : "";
    const relocatedText = vd.relocatedWindowCount > 0 ? ` · ${String(vd.relocatedWindowCount)} 个窗口运行中` : "";
    return `虚拟副屏已激活（${sizeText}${sourceLabel}${relocatedText}）`;
  }
  if (vd.secondaryMonitorAvailable) {
    return "已检测到扩展副屏（开启虚拟副屏模式后将直接使用该副屏）。";
  }
  if (vd.setupSummary !== undefined && vd.setupSummary !== null) {
    return vd.setupSummary;
  }
  if (vd.driverInstalled) {
    return "虚拟副屏驱动已就绪。";
  }
  return "未检测到扩展屏或虚拟副屏驱动。";
}

export function ComputerUseVirtualDisplayCard({
  draft,
  status,
  busy,
  onUpdate,
  onControl, onDesktop,
  onRefreshStatus,
  onReturnWindows,
  onInstallDriver,
}: {
  draft: ComputerUseConfiguration;
  status: ComputerUseStatus | null;
  busy: boolean;
  onUpdate: (next: ComputerUseConfiguration) => void;
  onControl: (start: boolean) => void;
  onDesktop: () => void;
  onRefreshStatus: () => void;
  onReturnWindows: () => void;
  onInstallDriver: () => void;
}): ReactElement {
  const shared = draft.workspaceMode === "shared";
  const unsupported = status?.supported === false;
  const vd = status?.virtualDisplay;
  const activeVirtualDisplay = Boolean(status?.running && vd?.active);
  const canAttachVirtualDisplay = Boolean(vd?.driverInstalled || vd?.secondaryMonitorAvailable);

  return (
    <SettingsConfigurationGroup title="虚拟副屏与工作屏幕" icon={Monitor} cardClassName="p-0">
      <div className="settings-general-row">
        <div>
          <h4>工作屏幕模式</h4>
          <p>{draft.workspaceMode === "background"
            ? "原地查看窗口、调用控件，不模拟鼠标和键盘。新开应用需要副屏，应用自身可能弹窗或抢焦点。"
            : draft.workspaceMode === "virtual_display"
              ? "将操作的窗口移至副屏，可在“副屏桌面”查看。系统鼠标和键盘仍与主屏共享。"
              : "优先调用后台控件，必要时允许使用真实鼠标和键盘。"}</p>
        </div>
        <Select
          value={draft.workspaceMode}
          disabled={busy || unsupported}
          onValueChange={(value) => {
            if (value === "shared" || value === "virtual_display" || value === "background") {
              onUpdate({ ...draft, workspaceMode: value });
            }
          }}
        >
          <SelectTrigger aria-label="工作屏幕模式" className="settings-general-select w-[220px] max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="background">智能后台</SelectItem>
            <SelectItem value="shared">共享当前桌面</SelectItem>
            <SelectItem value="virtual_display">AI 独立虚拟副屏</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div id="computer-display-status" className="settings-general-row flex-wrap">
        <section className="min-w-0 grow @min-[521px]:basis-[275px]">
          <h4>副屏环境状态</h4>
          <p aria-live="polite">{formatVirtualDisplaySummary(status)}</p>
          {activeVirtualDisplay ? <p>断开会停止所有对话的电脑控制。仅停止本对话请到「后台程序」。</p>
            : !draft.enabled ? <p>请先启用电脑控制。</p>
            : shared ? <p>选择虚拟副屏模式后可手动连接。</p>
            : draft.workspaceMode === "background" ? <p>智能后台按需连接副屏。</p> : null}
        </section>
        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          {activeVirtualDisplay ? <Button variant="outline" size="sm" disabled={busy} onClick={() => onControl(false)}
            title="断开副屏并停止所有对话的电脑控制"><Unplug size={16} />断开副屏</Button>
            : <Button variant="outline" size="sm" disabled={busy || unsupported || !draft.enabled || !canAttachVirtualDisplay || draft.workspaceMode !== "virtual_display"}
              onClick={() => onControl(true)}><Plug size={16} />连接副屏</Button>}
          <Button variant="outline" size="sm" disabled={busy || unsupported} onClick={onDesktop}>
            <MonitorPlay size={16} />打开副屏桌面
          </Button>
          {activeVirtualDisplay ?
            <IconButton label="拉回主屏" size="toolbar" disabled={busy || !vd?.relocatedWindowCount} onClick={onReturnWindows}><Undo2 size={16} /></IconButton>
          : <>
            {!canAttachVirtualDisplay && vd?.canInstallDriver !== false && <Button variant="outline" size="sm"
              disabled={busy || unsupported} onClick={onInstallDriver}>
              <Download size={16} />{vd?.installActionLabel ?? "安装虚拟屏驱动"}
            </Button>}
            <IconButton label="重新检测" size="toolbar" disabled={busy || unsupported} onClick={onRefreshStatus}><RefreshCw size={16} /></IconButton>
          </>}
        </div>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>虚拟副屏分辨率</h4>
          <p>{shared ? "仅在智能后台或虚拟副屏模式下生效。" : "自动创建虚拟显示器时的默认分辨率。"}</p>
        </div>
        <Select
          value={draft.virtualDisplayResolution}
          disabled={busy || unsupported || shared}
          onValueChange={(value) => {
            if (value === "1920x1080" || value === "1600x900" || value === "1280x720") {
              onUpdate({
                ...draft,
                virtualDisplayResolution: value,
              });
            }
          }}
        >
          <SelectTrigger aria-label="虚拟副屏分辨率" className="settings-general-select w-[180px] max-w-full">
            <SelectValue>{draft.virtualDisplayResolution.replace("x", " × ")}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="1920x1080">1920 × 1080 (推荐)</SelectItem>
            <SelectItem value="1600x900">1600 × 900</SelectItem>
            <SelectItem value="1280x720">1280 × 720</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div id="computer-display-return" className="settings-general-row">
        <div>
          <h4>停止时自动拉回窗口</h4>
          <p>{shared ? "仅在智能后台或虚拟副屏模式下生效。" : "断开副屏或退出控制时，将移到副屏的窗口还原到主屏。"}</p>
        </div>
        <label className="settings-switch has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:disabled]:grayscale">
          <input
            aria-label="停止时自动拉回窗口"
            type="checkbox"
            checked={draft.autoReturnWindowsOnStop}
            disabled={busy || unsupported || shared}
            onChange={(event) => onUpdate({ ...draft, autoReturnWindowsOnStop: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>

      <div id="computer-display-cursor" className="settings-general-row">
        <div>
          <h4>显示虚拟 AI 光标</h4>
          <p>用不同颜色区分各对话的光标，显示点击涟漪和操作标签。后台控件操作不会移动实体鼠标。</p>
        </div>
        <label className="settings-switch">
          <input
            aria-label="显示虚拟 AI 光标"
            type="checkbox"
            checked={draft.showAiCursor}
            disabled={busy || unsupported}
            onChange={(event) => onUpdate({ ...draft, showAiCursor: event.target.checked })}
          />
          <span aria-hidden="true" />
        </label>
      </div>
    </SettingsConfigurationGroup>
  );
}
