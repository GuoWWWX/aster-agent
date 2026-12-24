import { Spinner, TooltipAnchor } from "@agent/ui";
import { AppWindow, Code2, Database, FolderOpen, MessageSquareText, PanelRight, SlidersHorizontal } from "lucide-react";
import { SettingsInlineSkeleton } from "../components/settings-loading-view.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";
import { useEffect, useState, type ReactElement } from "react";
import {
  APPLICATION_DISPLAY_NAME,
  APPLICATION_HOME_ENVIRONMENT_VARIABLE,
  LEGACY_APPLICATION_HOME_ENVIRONMENT_VARIABLE,
  USAGE_TELEMETRY_PLUGIN_ID,
  type ApplicationStorageLocation,
} from "@agent/protocol";
import { ExternalControlCard } from "../plugins/external-control-card.js";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";

export function GeneralSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const defaultMessageDeliveryMode = useApplicationSettingsStore(
    (state) => state.defaultMessageDeliveryMode,
  );
  const setDefaultMessageDeliveryMode = useApplicationSettingsStore(
    (state) => state.setDefaultMessageDeliveryMode,
  );
  const sendShortcut = useApplicationSettingsStore((state) => state.sendShortcut);
  const setSendShortcut = useApplicationSettingsStore((state) => state.setSendShortcut);
  const autoPreviewInChat = useApplicationSettingsStore(state => state.autoPreviewInChat);
  const setAutoPreviewInChat = useApplicationSettingsStore(state => state.setAutoPreviewInChat);
  const showRawToolCalls = useApplicationSettingsStore(state => state.showRawToolCalls);
  const setShowRawToolCalls = useApplicationSettingsStore(state => state.setShowRawToolCalls);
  const showContextUsage = useApplicationSettingsStore((state) => state.showContextUsage);
  const setShowContextUsage = useApplicationSettingsStore((state) => state.setShowContextUsage);
  const openPluginDetail = useWorkbenchUiStore((state) => state.openPluginDetail);
  const language = useApplicationSettingsStore((state) => state.language);
  const setLanguage = useApplicationSettingsStore((state) => state.setLanguage);
  const closeBehavior = useApplicationSettingsStore((state) => state.closeBehavior);
  const setCloseBehavior = useApplicationSettingsStore((state) => state.setCloseBehavior);
  const filePanelOpen = useWorkbenchUiStore((state) => state.isFilePanelOpen);
  const projectNavigatorOpen = useWorkbenchUiStore(
    (state) => state.isProjectNavigatorOpen,
  );
  const setFilePanelOpen = useWorkbenchUiStore((state) => state.setFilePanelOpen);
  const setProjectNavigatorOpen = useWorkbenchUiStore(
    (state) => state.setProjectNavigatorOpen,
  );
  const [storageLocation, setStorageLocation] = useState<ApplicationStorageLocation | null>(
    () => getSettingsSnapshot(agentClient).storageLocation ?? null,
  );
  const [storageLocationBusy, setStorageLocationBusy] = useState(false);
  const [storageLocationError, setStorageLocationError] = useState<string | null>(null);

  useErrorMessageToast(storageLocationError, () => setStorageLocationError(null), "general-storage");

  useEffect(() => {
    let disposed = false;
    void agentClient.getApplicationStorageLocation().then(
      (location) => {
        patchSettingsSnapshot(agentClient, { storageLocation: location });
        if (!disposed) setStorageLocation(location);
      },
      (error) => {
        if (!disposed) setStorageLocationError(
          getUserErrorMessage(error, "无法读取软件数据目录"),
        );
      },
    );
    return () => {
      disposed = true;
    };
  }, [agentClient]);

  const chooseStorageLocation = async (): Promise<void> => {
    setStorageLocationBusy(true);
    setStorageLocationError(null);
    try {
      const location = await agentClient.chooseApplicationStorageLocation();
      if (location !== null) {
        patchSettingsSnapshot(agentClient, { storageLocation: location });
        setStorageLocation(location);
      }
    } catch (error) {
      setStorageLocationError(getUserErrorMessage(error, "无法选择软件数据目录"));
    } finally {
      setStorageLocationBusy(false);
    }
  };

  const resetStorageLocation = async (): Promise<void> => {
    setStorageLocationBusy(true);
    setStorageLocationError(null);
    try {
      const location = await agentClient.resetApplicationStorageLocation();
      patchSettingsSnapshot(agentClient, { storageLocation: location });
      setStorageLocation(location);
    } catch (error) {
      setStorageLocationError(getUserErrorMessage(error, "无法恢复默认数据目录"));
    } finally {
      setStorageLocationBusy(false);
    }
  };

  return (
    <SettingsSectionHeader
      bodyClassName="settings-section__body--general"
      eyebrow="应用默认行为"
      title="常规设置"
    >
      <section className="settings-general-category" aria-labelledby="application-close-heading">
        <h3 id="application-close-heading">
          <AppWindow aria-hidden="true" size={15} className="shrink-0 text-[var(--app-muted-foreground)]" />
          窗口与托盘
        </h3>
        <div className="settings-general-card">
          <article className="settings-general-row">
            <div>
              <h4>{language === "en-US" ? "Display Language" : "界面语言"}</h4>
              <p>
                {language === "en-US"
                  ? "Choose how tool names and labels are displayed across the workspace."
                  : "切换工具名称与界面提示的显示语言（英文函数名在原始调用详情中仍保持可见）。"}
              </p>
            </div>
            <div className="settings-segmented" role="group" aria-label={language === "en-US" ? "Display Language" : "界面语言"}>
              <button
                aria-pressed={language === "zh-CN"}
                type="button"
                onClick={() => setLanguage("zh-CN")}
              >
                简体中文
              </button>
              <button
                aria-pressed={language === "en-US"}
                type="button"
                onClick={() => setLanguage("en-US")}
              >
                English
              </button>
            </div>
          </article>

          <article className="settings-general-row">
            <div>
              <h4>关闭时隐藏到托盘</h4>
              <p>{closeBehavior === "hide" ? "关闭窗口后软件继续在系统托盘运行。" : closeBehavior === "quit" ? "关闭窗口时退出软件。" : "关闭窗口时询问隐藏到托盘还是退出。"}</p>
            </div>
            <label className="settings-switch">
              <input aria-label="关闭时隐藏到托盘" checked={closeBehavior === "hide"} type="checkbox"
                onChange={(event) => setCloseBehavior(event.target.checked ? "hide" : "ask")} />
              <span aria-hidden="true" />
            </label>
          </article>
        </div>
      </section>
      <section className="settings-general-category" aria-labelledby="conversation-editor-heading">
        <h3 id="conversation-editor-heading">
          <MessageSquareText aria-hidden="true" size={15} className="shrink-0 text-[var(--app-muted-foreground)]" />
          对话与编辑器
        </h3>
        <div className="settings-general-card">
          <article className="settings-general-row">
            <div>
              <h4>显示上下文与缓存用量</h4>
              <p>控制对话中的上下文环与速度/缓存遥测显示；更多显示项与展示位置可在插件中心自定义</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                className="inline-flex h-7 items-center gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--settings-control-bg,var(--app-panel-subtle))] px-2.5 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-foreground)] shadow-[var(--app-shadow-control)] hover:bg-[var(--app-hover)]"
                type="button"
                onClick={() => openPluginDetail({ pluginId: USAGE_TELEMETRY_PLUGIN_ID, section: "config" })}
              >
                <SlidersHorizontal aria-hidden="true" size={13} />
                插件配置
              </button>
              <label className="settings-switch">
                <input
                  aria-label="显示上下文与缓存用量"
                  checked={showContextUsage}
                  type="checkbox"
                  onChange={(event) => setShowContextUsage(event.target.checked)}
                />
                <span aria-hidden="true" />
              </label>
            </div>
          </article>

          <article className="settings-general-row">
            <div>
              <h4>发送快捷键</h4>
              <p>{sendShortcut === "enter" ? "按 Enter 发送，Shift+Enter 换行" : "按 Ctrl+Enter 发送，Enter 换行"}</p>
            </div>
            <div className="settings-segmented" role="group" aria-label="发送快捷键">
              <button
                aria-pressed={sendShortcut === "enter"}
                type="button"
                onClick={() => setSendShortcut("enter")}
              >
                Enter 发送
              </button>
              <button
                aria-pressed={sendShortcut === "ctrl_enter"}
                type="button"
                onClick={() => setSendShortcut("ctrl_enter")}
              >
                Ctrl+Enter 发送
              </button>
            </div>
          </article>

          <article className="settings-general-row">
            <div>
              <h4>运行中消息投递</h4>
              <p>
                {defaultMessageDeliveryMode === "queue"
                  ? "默认加入待发送队列"
                  : "默认介入当前任务"}
              </p>
            </div>
            <div className="settings-segmented" role="group" aria-label="运行中消息默认投递方式">
              <button
                aria-pressed={defaultMessageDeliveryMode === "queue"}
                type="button"
                onClick={() => setDefaultMessageDeliveryMode("queue")}
              >
                排队
              </button>
              <button
                aria-pressed={defaultMessageDeliveryMode === "steer"}
                type="button"
                onClick={() => setDefaultMessageDeliveryMode("steer")}
              >
                直接
              </button>
            </div>
          </article>

        </div>
      </section>

      <section className="settings-general-category" aria-labelledby="workspace-heading">
        <h3 id="workspace-heading">
          <PanelRight aria-hidden="true" size={15} className="shrink-0 text-[var(--app-muted-foreground)]" />
          工作区
        </h3>
        <div className="settings-general-card">
          <article className="settings-general-row">
            <div>
              <h4>对话列表</h4>
              <p>在对话页左侧显示项目、置顶和所有对话</p>
            </div>
            <label className="settings-switch">
              <input
                aria-label="显示对话列表"
                checked={projectNavigatorOpen}
                type="checkbox"
                onChange={(event) => setProjectNavigatorOpen(event.target.checked)}
              />
              <span aria-hidden="true" />
            </label>
          </article>

          <article className="settings-general-row">
            <div>
              <h4>自动运行对话预览</h4>
              <p>同时播放可见的预览，滚出视野时暂停。关闭后，点击播放才加载对话预览。</p>
            </div>
            <label className="settings-switch">
              <input aria-label="自动运行对话预览" type="checkbox" checked={autoPreviewInChat}
                onChange={event => setAutoPreviewInChat(event.target.checked)} />
              <span aria-hidden="true" />
            </label>
          </article>
          <article className="settings-general-row">
            <div>
              <h4>右侧工作区</h4>
              <p>显示文件、终端和子对话标签</p>
            </div>
            <label className="settings-switch">
              <input
                aria-label="显示右侧工作区"
                checked={filePanelOpen}
                type="checkbox"
                onChange={(event) => setFilePanelOpen(event.target.checked)}
              />
              <span aria-hidden="true" />
            </label>
          </article>
        </div>
      </section>

      <section className="settings-general-category" aria-labelledby="storage-location-heading">
        <h3 id="storage-location-heading">
          <Database aria-hidden="true" size={15} className="shrink-0 text-[var(--app-muted-foreground)]" />
          数据存储
        </h3>
        <div className="settings-general-card">
          <article className="settings-general-row">
            <div className="min-w-0 flex-1">
              <h4>{APPLICATION_DISPLAY_NAME} 数据目录</h4>
              <p>保存配置、对话、附件、本地数据库和无项目对话的工作文件。</p>
              {storageLocation === null && storageLocationError === null ? (
                <div className="mt-[5px] grid gap-1.5">
                  <span
                    aria-hidden="true"
                    className="app-loading-bone block h-7 w-full rounded-[var(--app-radius-small)]"
                  />
                  <SettingsInlineSkeleton label="正在读取数据目录…" />
                </div>
              ) : (
                <TooltipAnchor content={storageLocation?.activePath} delay={300} interactive>
                  <code className="mt-[5px] block truncate rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--settings-control-bg,var(--app-panel-subtle))] px-2.5 py-1 font-mono text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
                    {storageLocation?.activePath ?? "无法读取数据目录"}
                  </code>
                </TooltipAnchor>
              )}
              {storageLocation?.restartRequired ? (
                <p className="break-all text-[var(--app-status-warning-fg)]">
                  重启后使用：{storageLocation.configuredPath}。原目录内容不会被删除或自动搬迁。
                </p>
              ) : null}
              {storageLocation?.source === "environment" ? (
                <p>
                  当前由 {APPLICATION_HOME_ENVIRONMENT_VARIABLE} 或兼容的
                  {` ${LEGACY_APPLICATION_HOME_ENVIRONMENT_VARIABLE}`} 环境变量控制。
                </p>
              ) : null}
              {storageLocation?.configurationError ? (
                <p className="text-[var(--app-destructive)]">
                  目录设置无法读取，当前已回退到默认目录；重新选择或恢复默认可修复。
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-[5px]">
              <button
                className="settings-secondary-button"
                disabled={storageLocationBusy || storageLocation === null || !storageLocation.canChange}
                type="button"
                onClick={() => void chooseStorageLocation()}
              >
                {storageLocationBusy ? (
                  <Spinner aria-hidden="true" size={14} />
                ) : (
                  <FolderOpen aria-hidden="true" size={14} />
                )}
                选择目录
              </button>
              <button
                className="settings-secondary-button"
                disabled={
                  storageLocationBusy
                  || storageLocation === null
                  || !storageLocation.canChange
                  || (storageLocation.source === "default"
                    && !storageLocation.configurationError
                    && !storageLocation.restartRequired)
                }
                type="button"
                onClick={() => void resetStorageLocation()}
              >
                恢复默认
              </button>
            </div>
          </article>
        </div>
      </section>

      <section className="settings-general-category" aria-labelledby="developer-mode-heading">
        <h3 id="developer-mode-heading">
          <Code2 aria-hidden="true" size={15} className="shrink-0 text-[var(--app-muted-foreground)]" />
          开发者模式
        </h3>
        <div className="settings-general-card">
          <article className="settings-general-row">
            <div>
              <h4>显示工具原始调用</h4>
              <p>在工具行显示眼睛按钮。点击时读取该次调用的参数和返回结果，重新打开可获取最新状态。</p>
            </div>
            <label className="settings-switch">
              <input
                aria-label="显示工具原始调用"
                checked={showRawToolCalls}
                type="checkbox"
                onChange={event => setShowRawToolCalls(event.target.checked)}
              />
              <span aria-hidden="true" />
            </label>
          </article>
        </div>
      </section>

      <section className="settings-general-category">
        <ExternalControlCard agentClient={agentClient} />
      </section>
    </SettingsSectionHeader>
  );
}
