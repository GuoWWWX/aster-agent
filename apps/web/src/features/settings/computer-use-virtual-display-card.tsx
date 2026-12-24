import type { ReactElement } from "react";
import { Download, Eye, Monitor, RefreshCw, Undo2 } from "lucide-react";
import type {
  ComputerUseConfiguration,
  ComputerUseStatus,
} from "@agent/protocol";
import {
  Select,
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
    return "虚拟副屏驱动/组件已就绪（启动控制时自动挂载，停止或按 Esc 自动卸载）。";
  }
  return "未检测到物理副屏或虚拟副屏组件（需安装驱动或组件后启用无物理副屏隔离模式）。";
}

export function ComputerUseVirtualDisplayCard({
  draft,
  status,
  busy,
  onUpdate,
  onRefreshStatus,
  onOpenPreview,
  onReturnWindows,
  onInstallDriver,
}: {
  draft: ComputerUseConfiguration;
  status: ComputerUseStatus | null;
  busy: boolean;
  onUpdate: (next: ComputerUseConfiguration) => void;
  onRefreshStatus: () => void;
  onOpenPreview: () => void;
  onReturnWindows: () => void;
  onInstallDriver: () => void;
}): ReactElement {
  const unsupported = status?.supported === false;
  const vd = status?.virtualDisplay;
  const activeVirtualDisplay = Boolean(status?.running && vd?.active);
  const canAttachVirtualDisplay = Boolean(vd?.driverInstalled || vd?.secondaryMonitorAvailable);

  return (
    <SettingsConfigurationGroup title="工作屏幕与虚拟鼠标" icon={Monitor} cardClassName="p-0">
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
            <SelectItem value="virtual_display">AI 独立虚拟副屏（不占主屏）</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="settings-general-row">
        <div>
          <h4>副屏环境状态</h4>
          <p aria-live="polite">{formatVirtualDisplaySummary(status)}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-[6px]">
          {activeVirtualDisplay ? (
            <>
              <button
                className="settings-secondary-button inline-flex items-center gap-1.5"
                type="button"
                disabled={busy}
                onClick={onOpenPreview}
              >
                <Eye size={15} aria-hidden="true" />
                打开实时预览
              </button>
              <button
                className="settings-secondary-button inline-flex items-center gap-1.5"
                type="button"
                disabled={busy || (vd?.relocatedWindowCount ?? 0) === 0}
                onClick={onReturnWindows}
              >
                <Undo2 size={15} aria-hidden="true" />
                拉回主屏
              </button>
            </>
          ) : (
            <>
              {!canAttachVirtualDisplay && vd?.canInstallDriver !== false ? (
                <button
                  className="settings-secondary-button inline-flex items-center gap-1.5"
                  type="button"
                  disabled={busy || unsupported}
                  onClick={onInstallDriver}
                >
                  <Download size={15} aria-hidden="true" />
                  {vd?.installActionLabel ?? "安装虚拟屏驱动"}
                </button>
              ) : null}
              <button
                className="settings-secondary-button inline-flex items-center gap-1.5"
                type="button"
                disabled={busy || unsupported}
                onClick={onRefreshStatus}
              >
                <RefreshCw size={15} aria-hidden="true" />
                重新检测
              </button>
            </>
          )}
        </div>
      </div>

      {draft.workspaceMode !== "shared" ? (
        <>
          <div className="settings-general-row">
            <div>
              <h4>虚拟副屏分辨率</h4>
              <p>自动创建虚拟显示器时的默认分辨率。</p>
            </div>
            <Select
              value={draft.virtualDisplayResolution}
              disabled={busy || unsupported}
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
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="1920x1080">1920 × 1080 (推荐)</SelectItem>
                <SelectItem value="1600x900">1600 × 900</SelectItem>
                <SelectItem value="1280x720">1280 × 720</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="settings-general-row">
            <div>
              <h4>停止时自动拉回窗口</h4>
              <p>停止控制或按 Esc 退出后，自动将移到虚拟副屏的软件窗口还原回主屏幕。</p>
            </div>
            <label className="settings-switch">
              <input
                aria-label="停止时自动拉回窗口"
                type="checkbox"
                checked={draft.autoReturnWindowsOnStop}
                disabled={busy || unsupported}
                onChange={(event) => onUpdate({ ...draft, autoReturnWindowsOnStop: event.target.checked })}
              />
              <span aria-hidden="true" />
            </label>
          </div>
        </>
      ) : null}

      <div className="settings-general-row">
        <div>
          <h4>显示虚拟 AI 光标</h4>
          <p>控制期间 AI 光标会在默认停靠位常驻显示，不同对话或分路操作使用不同样式与配色区分，并绘制涟漪与操作标签（后台 UIA 直调不会移动实体鼠标，也不会出现在 AI 截图中）。</p>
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
