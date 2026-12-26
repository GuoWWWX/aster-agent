import { disconnectDisplay } from "../display/use-display-frame.js";
import { useVisiblePanel } from "../../shared/ui/use-visible-panel.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { AppWindow, MonitorCog, Plus, Shield, ShieldCheck, ShieldOff, Square, Trash2 } from "lucide-react";
import { computerUseConfigurationSchema, DEFAULT_COMPUTER_USE_CONFIGURATION, type ComputerApplicationIcons, type ComputerUseConfiguration, type ComputerUseStatus } from "@agent/protocol";
import {
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  showMessage,
} from "@agent/ui";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { ComputerUseVirtualDisplayCard } from "./computer-use-virtual-display-card.js";
import { SettingsConfigurationGroup } from "./components/settings-configuration-card.js";
import { SettingsLoadingView } from "./components/settings-loading-view.js";
import { SettingsSectionHeader } from "./components/settings-section-header.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "./settings-snapshot-cache.js";
import { useQueuedAutoSave } from "./use-queued-auto-save.js";
const errorMessage = (reason: unknown): string => getUserErrorMessage(reason, "电脑控制操作失败。");

export function ComputerUseSettings({
  agentClient,
  embedded = false,
  active = true,
}: {
  agentClient: AgentClient;
  embedded?: boolean;
  active?: boolean;
}): ReactElement {
  const visible = useVisiblePanel(active);
  const cached = getSettingsSnapshot(agentClient).computerUse;
  const [draft, setDraft] = useState<ComputerUseConfiguration>(
    () => cached?.configuration ?? structuredClone(DEFAULT_COMPUTER_USE_CONFIGURATION),
  );
  const [status, setStatus] = useState<ComputerUseStatus | null>(() => cached?.status ?? null);
  const [loaded, setLoaded] = useState(cached !== undefined);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [icons, setIcons] = useState<ComputerApplicationIcons>(() => cached?.icons ?? {});
  const loadedIcons = useRef<string | null>(
    cached?.icons === undefined
      ? null
      : [...cached.configuration.applications, ...cached.configuration.blockedApplications]
          .map((value) => `${value.id}:${value.executablePath}`)
          .join("|"),
  );
  const baseline = useRef<ComputerUseConfiguration>(
    cached?.configuration ?? structuredClone(DEFAULT_COMPUTER_USE_CONFIGURATION),
  );
  const statusRef = useRef<ComputerUseStatus | null>(status);
  const iconsRef = useRef<ComputerApplicationIcons>(icons);
  useEffect(() => {
    statusRef.current = status;
    iconsRef.current = icons;
  }, [icons, status]);
  const currentRevision = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const clearError = useCallback((): void => setError(null), []);
  useErrorMessageToast(error, clearError, "computer-use");
  useEffect(() => {
    let disposed = false;
    void Promise.all([agentClient.getComputerUseConfiguration(), agentClient.getComputerUseStatus()]).then(([configuration, nextStatus]) => {
      if (disposed) return;
      if (currentRevision.current === 0) {
        baseline.current = configuration;
        setDraft(configuration);
      }
      setStatus(nextStatus);
      setLoaded(true);
      setLoadFailed(false);
      patchSettingsSnapshot(agentClient, {
        computerUse: {
          configuration: currentRevision.current === 0 ? configuration : baseline.current,
          icons: iconsRef.current,
          status: nextStatus,
        },
      });
    }, (reason: unknown) => {
      if (!disposed) {
        setLoadFailed(true);
        setError(errorMessage(reason));
      }
    });
    return () => { disposed = true; };
  }, [agentClient]);
  const save = useQueuedAutoSave({
    revision, value: draft,
    validate: (value) => { const parsed = computerUseConfigurationSchema.safeParse(value); return parsed.success ? parsed.data : null; },
    save: async (value) => {
      const saved = await agentClient.saveComputerUseConfiguration(value, baseline.current.applications);
      return { saved, nextStatus: await agentClient.getComputerUseStatus().catch(() => null) };
    },
    onSaved: ({ saved: value, nextStatus }, savedRevision) => {
      if (savedRevision === currentRevision.current) { baseline.current = value; setDraft(value); }
      statusRef.current = nextStatus;
      setStatus(nextStatus);
      if (nextStatus !== null) {
        patchSettingsSnapshot(agentClient, {
          computerUse: { configuration: value, icons: iconsRef.current, status: nextStatus },
        });
      }
    },
    onError: (reason) => setError(errorMessage(reason)),
  });
  useEffect(() => {
    if (!visible || !loaded || busy || (save.state !== "idle" && save.state !== "saved")) return undefined;
    let disposed = false;
    const timer = window.setInterval(() => {
      void Promise.all([agentClient.getComputerUseStatus(), agentClient.getComputerUseConfiguration()]).then(([value, configuration]) => {
        if (!disposed) {
          baseline.current = configuration;
          setStatus(value);
          setDraft(configuration);
          patchSettingsSnapshot(agentClient, {
            computerUse: { configuration, icons: iconsRef.current, status: value },
          });
        }
      }, (reason: unknown) => { if (!disposed) setError(errorMessage(reason)); });
    }, 3000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [agentClient, loaded, busy, save.state, revision, visible]);
  const iconKey = [...draft.applications, ...draft.blockedApplications].map((value) => `${value.id}:${value.executablePath}`).join("|");
  useEffect(() => {
    if (!loaded || (save.state !== "idle" && save.state !== "saved") || loadedIcons.current === iconKey) return undefined;
    let disposed = false;
    void agentClient.getComputerUseApplicationIcons().then((value) => {
      if (!disposed) {
        setIcons(value);
        loadedIcons.current = iconKey;
        if (statusRef.current !== null) {
          patchSettingsSnapshot(agentClient, {
            computerUse: { configuration: baseline.current, icons: value, status: statusRef.current },
          });
        }
      }
    }, (reason: unknown) => { if (!disposed) setError(errorMessage(reason)); });
    return () => { disposed = true; };
  }, [agentClient, loaded, iconKey, save.state]);
  const update = (value: ComputerUseConfiguration): void => { currentRevision.current++; setDraft(value); setRevision(currentRevision.current); setError(null); };
  const addApplication = async (list: "applications" | "blockedApplications"): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const application = await agentClient.chooseComputerApplication();
      if (application === null) return;
      if (draft[list].some((value) => value.executablePath.toLowerCase() === application.executablePath.toLowerCase())) {
        setError(list === "applications" ? "该软件已经在永久授权列表中。" : "该软件已经在黑名单中。"); return;
      }
      update({ ...draft, [list]: [...draft[list], application] });
    } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const applicationList = (list: "applications" | "blockedApplications"): ReactElement => draft[list].length === 0
    ? <p className="m-0 px-[18px] pb-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">{list === "applications" ? "尚未授权任何软件" : "黑名单为空"}</p>
    : <ul className="m-0 min-w-0 list-none border-t border-[var(--settings-row-divider,var(--app-border))] p-0">{draft[list].map((application) => <li key={application.id} className="settings-general-row">
      <div className="flex min-w-0 items-center gap-3">
        {icons[application.id] ? <img src={icons[application.id] ?? undefined} alt="" className="size-8 shrink-0 object-contain" /> : <AppWindow aria-hidden="true" size={32} className="shrink-0 text-[var(--app-muted-foreground)]" />}
        <div className="min-w-0"><h4 className="break-words">{application.name}</h4><p className="break-all">{application.executablePath}</p></div>
      </div>
      <div className="flex shrink-0 items-center gap-[5px]">
        <label className="settings-switch"><input type="checkbox" aria-label={`${list === "applications" ? "允许" : "禁止"}控制 ${application.name}`} checked={application.enabled} disabled={busy} onChange={(event) => update({ ...draft, [list]: draft[list].map((value) => value.id === application.id ? { ...value, enabled: event.target.checked } : value) })} /><span aria-hidden="true" /></label>
        <IconButton label={list === "applications" ? `移除 ${application.name} 的授权` : `从黑名单移除 ${application.name}`} disabled={busy} onClick={() => update({ ...draft, [list]: draft[list].filter((value) => value.id !== application.id) })}><Trash2 size={15} /></IconButton>
      </div>
    </li>)}</ul>;
  const openDesktop = async () => {
    if (await save.flush()) useWorkbenchUiStore.getState().setActiveActivity("display");
  };
  const control = async (start: boolean): Promise<void> => {
    setBusy(true); setError(null);
    try {
      if (!(await save.flush())) return;
      const nextStatus = start ? await agentClient.startComputerUse() : (await disconnectDisplay(agentClient), await agentClient.getComputerUseStatus());
      syncStatus(nextStatus);
      if (start && draft.workspaceMode === "virtual_display" && !nextStatus.virtualDisplay?.active) {
        setError("副屏未连接，请检查副屏环境状态。");
      }
    } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const syncStatus = (nextStatus: ComputerUseStatus): void => {
    statusRef.current = nextStatus;
    setStatus(nextStatus);
    patchSettingsSnapshot(agentClient, {
      computerUse: { configuration: baseline.current, icons: iconsRef.current, status: nextStatus },
    });
  };
  const refreshStatus = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      syncStatus(await agentClient.getComputerUseStatus());
    } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const returnWindows = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const nextStatus = await agentClient.returnComputerUseWindows();
      syncStatus(nextStatus);
      showMessage({ id: "computer-use-return-windows", title: "已将虚拟副屏窗口拉回主屏幕。", type: "success" });
    } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const installDriver = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const result = await agentClient.installComputerUseVirtualDisplayDriver();
      showMessage({ id: "computer-use-vdd-install", title: result.message, type: "info" });
    } catch (reason) { setError(errorMessage(reason)); } finally { setBusy(false); }
  };
  const content = !loaded && !loadFailed ? (
    <SettingsLoadingView variant="cards" cardCount={3} label="正在加载电脑控制设置…" />
  ) : (
    <>
      {!loaded ? <p className="text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">无法读取电脑控制设置，请稍后重试。</p> : <div className="settings-content-reveal grid min-w-0 content-start gap-[22px]">
      <SettingsConfigurationGroup title="电脑控制" icon={MonitorCog} cardClassName="p-0">
        <div className="settings-general-row"><div><h4>启用电脑控制</h4><p>默认关闭；点击“启动控制”后屏幕四角显示蓝色边框，AI 才能按软件授权规则操作桌面或绘制屏幕标记。{draft.workspaceMode === "virtual_display" || status?.virtualDisplay?.active
          ? "副屏已打开时，Esc 只清除屏幕标记。要断开，请点击「断开副屏」。"
          : "正常使用鼠标和键盘不会退出；有屏幕标记时按 Esc 先清除标记，清除后再按 Esc 立即退出。"}</p></div>
          <label className="settings-switch"><input aria-label="启用电脑控制" type="checkbox" checked={draft.enabled} disabled={busy || status?.supported === false} onChange={(event) => update({ ...draft, enabled: event.target.checked })} /><span aria-hidden="true" /></label></div>
        <div className="settings-general-row"><div><h4>控制进程</h4><p aria-live="polite">{status?.supported === false ? (status.virtualDisplay?.setupSummary ?? "当前环境暂不支持桌面控制，请在受支持的桌面客户端使用。") : status?.running ? `${status.elevated ? "运行中 · 管理员权限" : "运行中 · 普通权限"}${(status.annotations?.count ?? 0) > 0 ? ` · 标记中（${String(status.annotations?.count ?? 0)} 项）` : ""}` : "未启动"}</p></div>
          <div className="flex shrink-0 gap-[5px]">
            <button className="settings-secondary-button" type="button" disabled={busy || !draft.enabled || status?.supported === false || status?.running} onClick={() => void control(true)}>{busy ? "处理中…" : "启动控制"}</button>
            <IconButton label={status?.virtualDisplay?.active ? "断开副屏并停止所有对话的电脑控制" : "停止电脑控制"} disabled={busy || !status?.running} onClick={() => void control(false)}><Square size={15} /></IconButton>
          </div></div>
      </SettingsConfigurationGroup>
      <ComputerUseVirtualDisplayCard
        draft={draft}
        status={status}
        busy={busy}
        onUpdate={update}
        onControl={start => void control(start)}
        onDesktop={() => void openDesktop()}
        onRefreshStatus={() => void refreshStatus()}
        onReturnWindows={() => void returnWindows()}
        onInstallDriver={() => void installDriver()}
      />
      <SettingsConfigurationGroup title="实时窗口感知" icon={AppWindow} cardClassName="p-0">
        <div className="settings-general-row">
          <div><h4>实时窗口感知</h4><p>操作已授权窗口后，最多连续采样 8 秒。仅随下一次模型请求发送有变化的窗口画面，可能增加图片用量。关闭后恢复按需截图。</p></div>
          <label className="settings-switch">
            <input aria-label="启用实时窗口感知" type="checkbox" checked={draft.liveWindowVision}
              disabled={busy || status?.supported === false}
              onChange={(event) => update({ ...draft, liveWindowVision: event.target.checked })} />
            <span aria-hidden="true" />
          </label>
        </div>
        {draft.liveWindowVision ? <div className="settings-general-row">
          <div><h4>采样频率</h4><p>频率越高，CPU 占用越高。仅在电脑控制开启时生效，不开启麦克风。</p></div>
          <Select value={String(draft.liveWindowFps)} disabled={busy || status?.supported === false}
            onValueChange={(value) => {
              if (value === "1" || value === "2" || value === "4") {
                update({ ...draft, liveWindowFps: value === "1" ? 1 : value === "4" ? 4 : 2 });
              }
            }}>
            <SelectTrigger aria-label="采样频率" className="settings-general-select w-[170px] max-w-full"><SelectValue /></SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="1">1 帧/秒</SelectItem>
              <SelectItem value="2">2 帧/秒</SelectItem>
              <SelectItem value="4">4 帧/秒</SelectItem>
            </SelectContent>
          </Select>
        </div> : null}
      </SettingsConfigurationGroup>
      <SettingsConfigurationGroup title="操作权限" icon={Shield} cardClassName="p-0">
        <div className="settings-general-row"><div><h4>软件授权模式</h4><p>逐个授权时，首次访问软件会询问“仅本次允许”或“永久允许”。仅本次授权在停止控制后失效；黑名单在所有模式下均优先禁止访问。对话的操作审批仍按原设置执行。</p></div>
          <Select value={draft.accessMode} disabled={busy || status?.supported === false} onValueChange={(value) => { if (value === "ask" || value === "all") update({ ...draft, accessMode: value }); }}>
            <SelectTrigger aria-label="软件授权模式" className="settings-general-select w-[170px] max-w-full"><SelectValue /></SelectTrigger>
            <SelectContent align="end"><SelectItem value="ask">逐个软件授权</SelectItem><SelectItem value="all">允许所有软件</SelectItem></SelectContent>
          </Select></div>
        <div className="settings-general-row"><div><h4 id="computer-applications">永久授权</h4><p>首次访问时选择“永久允许”的软件会显示在这里，也可手动添加。逐个授权模式下，关闭后会重新询问；禁止访问请加入黑名单。</p></div>
          <button className="settings-secondary-button shrink-0" type="button" disabled={busy || status?.supported === false || draft.applications.length >= 100} onClick={() => void addApplication("applications")}><Plus size={15} aria-hidden="true" />添加软件</button></div>
        {applicationList("applications")}
      </SettingsConfigurationGroup>
      <SettingsConfigurationGroup title="黑名单" icon={ShieldOff} cardClassName="p-0">
        <div className="settings-general-row"><div><h4>禁止控制的软件</h4><p>即使开启“允许所有软件”或曾经授权，黑名单中的软件也不能被查看或操作。</p></div>
          <button className="settings-secondary-button shrink-0" type="button" disabled={busy || status?.supported === false || draft.blockedApplications.length >= 100} onClick={() => void addApplication("blockedApplications")}><Plus size={15} aria-hidden="true" />添加黑名单</button></div>
        {applicationList("blockedApplications")}
      </SettingsConfigurationGroup>
      <SettingsConfigurationGroup title="管理员权限" icon={ShieldCheck} cardClassName="p-0">
        <div className="settings-general-row"><div><h4>以管理员权限启动控制进程</h4><p>需要操作管理员窗口时开启，再点击“启动控制”并确认 Windows UAC。仅控制进程提权，关闭后不会保留管理员会话。</p></div>
          <label className="settings-switch"><input aria-label="管理员模式" type="checkbox" checked={draft.administrator} disabled={busy || status?.supported === false} onChange={(event) => update({ ...draft, administrator: event.target.checked })} /><span aria-hidden="true" /></label></div>
        <p className="px-[18px] pb-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">修改权限会停止控制进程。管理员模式不扩大软件授权范围，也不能操作 UAC 安全桌面。</p>
      </SettingsConfigurationGroup>
      <p aria-live="polite" className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">{save.state === "saving" || save.state === "pending" ? "正在保存…" : save.state === "saved" ? "已保存" : save.state === "failed" ? "保存失败" : "设置自动保存"}</p>
    </div>}
    </>
  );

  if (embedded) {
    return <div className="grid min-w-0 content-start gap-5">{content}</div>;
  }

  return (
    <SettingsSectionHeader
      title="电脑控制"
      eyebrow="Computer use · 桌面软件操作"
      bodyClassName="settings-section__body--general"
    >
      {content}
    </SettingsSectionHeader>
  );
}
