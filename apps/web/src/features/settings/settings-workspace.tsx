import { SlidingActiveIndicator } from "@agent/ui";
import { Search, X } from "lucide-react";
import { ModelReasoningCatalogSettings } from "./model-reasoning-catalog-settings.js";
import { ComputerUseSettings } from "./computer-use-settings.js";
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type CSSProperties } from "react";
import { isWorkbenchPanelResizing, subscribeWorkbenchPanelResizeEnd } from "../../components/layout/live-panel-resize.js";
import { ResizableDivider } from "../../components/layout/resizable-divider.js";
import { type AgentClient } from "@agent/client";
import { useWorkbenchUiStore, SETTINGS_NAVIGATION_WIDTH_RANGE } from "../../stores/workbench-ui-store.js";
import { SETTINGS_NAVIGATION } from "./settings-navigation-meta.js";
import { matchesSettingsQuery, SETTINGS_SEARCH_ITEMS, type SettingsSearchItem } from "./settings-search.js";
import { AgentTeamSettings } from "./agent-team-settings.js";
import { MemorySettings } from "./memory/memory-settings-page.js";
import "./settings-workspace.css";
import { GeneralSettings } from "./general/general-settings-page.js";
import { ModelsSettings } from "./models/model-settings-page.js";
import { McpSettings } from "./mcp/mcp-settings-page.js";
import { PluginSettings } from "./plugins/plugin-settings-page.js";
import { SkillsSettings } from "./skills/skill-settings-page.js";
import { ArchivedConversationsSettings } from "./archived/archived-conversations-settings-page.js";
import { PermissionsSettings } from "./permissions/permissions-settings-page.js";
import { BrowserSettings } from "./browser/browser-settings-page.js";
import { TerminalSettings } from "./terminal/terminal-settings-page.js";
import { VoiceSettings } from "./voice/voice-settings-page.js";
import { SoundSettings } from "./sounds/sound-settings-page.js";
import { AppearanceSettings } from "./appearance/appearance-settings-page.js";
import { AccountSettings } from "./accounts/account-settings-page.js";
import { AboutSettings } from "./about/about-settings-page.js";

export function SettingsWorkspace({
  active = true,
  agentClient,
}: {
  active?: boolean;
  agentClient: AgentClient;
}): ReactElement {
  const [navigationQuery, setNavigationQuery] = useState("");
  const [searchTarget, setSearchTarget] = useState<SettingsSearchItem | null>(null);
  const [locatedTarget, setLocatedTarget] = useState<SettingsSearchItem | null>(null);
  const filteredNavigation = SETTINGS_NAVIGATION.filter((item) => (
    matchesSettingsQuery(navigationQuery, item.label)
  ));
  const searchResults = navigationQuery.trim() === "" ? [] : SETTINGS_SEARCH_ITEMS.filter((item) => (
    matchesSettingsQuery(navigationQuery, item.label, item.keywords ?? "", SETTINGS_NAVIGATION.find((section) => section.id === item.section)?.label ?? "")
  ));
  const activeSection = useWorkbenchUiStore((state) => state.settingsSection);
  const renderedSection = useDeferredValue(activeSection);
  const isSwitchingSection = renderedSection !== activeSection;
  const setActiveSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const navigationWidth = useWorkbenchUiStore((state) => state.settingsNavigationWidth);
  const setNavigationWidth = useWorkbenchUiStore((state) => state.setSettingsNavigationWidth);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navItemsRef = useRef<HTMLDivElement>(null);
  const navContentRef = useRef<HTMLDivElement>(null);
  const navScrollTopRef = useRef(0);
  const sectionScrollTopsRef = useRef<Partial<Record<typeof renderedSection, number>>>({});
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (workspace === null) return;
    let pendingFlush = false;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined || entry.contentRect.width <= 0) return;
      if (isWorkbenchPanelResizing()) {
        pendingFlush = true;
        return;
      }
      pendingFlush = false;
      setAvailableWidth(entry.contentRect.width);
    });
    observer.observe(workspace);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingFlush || workspace.clientWidth <= 0) return;
      pendingFlush = false;
      setAvailableWidth(workspace.clientWidth);
    });
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    const navItems = navItemsRef.current;
    if (navItems !== null && navItems.scrollTop !== navScrollTopRef.current) {
      navItems.scrollTop = navScrollTopRef.current;
    }
    const sectionBody = contentRef.current?.querySelector<HTMLElement>(".settings-section__body");
    const savedScrollTop = sectionScrollTopsRef.current[renderedSection] ?? 0;
    if (sectionBody !== null && sectionBody !== undefined && sectionBody.scrollTop !== savedScrollTop) {
      sectionBody.scrollTop = savedScrollTop;
    }
  }, [active, renderedSection]);

  useEffect(() => {
    const content = contentRef.current;
    if (content === null || searchTarget === null || searchTarget.section !== renderedSection) return;
    let highlighted: HTMLElement | null = null;
    let previousTabIndex: string | null = null;
    const locate = (): boolean => {
      const target = content.querySelector<HTMLElement>(searchTarget.selector);
      if (target === null) return false;
      highlighted = target.closest<HTMLElement>(".settings-general-row, .settings-field, label") ?? target;
      previousTabIndex = highlighted.getAttribute("tabindex");
      highlighted.setAttribute("data-settings-search-highlight", "true");
      highlighted.setAttribute("tabindex", "-1");
      highlighted.scrollIntoView?.({ block: "center", behavior: "instant" });
      highlighted.focus({ preventScroll: true });
      setLocatedTarget(searchTarget);
      return true;
    };
    // Configuration pages load asynchronously; locate once the requested field mounts.
    const observer = new MutationObserver(() => { if (locate()) observer.disconnect(); });
    if (!locate()) observer.observe(content, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (highlighted === null) return;
      highlighted.removeAttribute("data-settings-search-highlight");
      if (previousTabIndex === null) highlighted.removeAttribute("tabindex");
      else highlighted.setAttribute("tabindex", previousTabIndex);
    };
  }, [renderedSection, searchTarget]);

  const maximumWidth = availableWidth === null ? SETTINGS_NAVIGATION_WIDTH_RANGE.max
    : Math.max(SETTINGS_NAVIGATION_WIDTH_RANGE.min, Math.min(SETTINGS_NAVIGATION_WIDTH_RANGE.max, availableWidth - 520));
  const displayedWidth = Math.min(navigationWidth, maximumWidth);

  return (
    <section className="settings-workspace" aria-labelledby="settings-workspace-heading">
      <div ref={workspaceRef} className="settings-workspace__body" style={{ "--settings-navigation-width": `${displayedWidth}px` } as CSSProperties}>
        <nav className="settings-navigation" aria-label="设置分区">
          <h1 id="settings-workspace-heading" className="m-0 mb-3 px-2.5 text-[length:var(--app-font-size-title)] font-semibold tracking-[-0.015em] text-[var(--app-foreground)]">设置</h1>
          <label className="settings-navigation__search app-search-field mx-1 mb-3 shrink-0">
            <Search aria-hidden="true" size={15} />
            <input
              ref={searchInputRef}
              aria-label="搜索设置"
              placeholder="搜索设置"
              value={navigationQuery}
              onChange={(event) => { setNavigationQuery(event.target.value); setSearchTarget(null); }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && navigationQuery.length > 0) {
                  event.preventDefault();
                  setNavigationQuery("");
                  setSearchTarget(null);
                }
              }}
            />
            {navigationQuery.length > 0 ? (
              <button
                aria-label="清空设置搜索"
                type="button"
                onClick={() => {
                  setNavigationQuery("");
                  setSearchTarget(null);
                  searchInputRef.current?.focus();
                }}
              >
                <X aria-hidden="true" size={14} />
              </button>
            ) : null}
          </label>
          <div
            ref={navItemsRef}
            className="settings-navigation__items"
            onScroll={(event) => {
              if (!active) return;
              navScrollTopRef.current = event.currentTarget.scrollTop;
            }}
          >
            <SlidingActiveIndicator
              activeKey={activeSection}
              className="settings-navigation__active-indicator"
              containerRef={navItemsRef}
              contentRef={navContentRef}
              layoutKey={`${navigationQuery}:${displayedWidth}:${active ? "1" : "0"}`}
              targetSelector='.settings-navigation__item[data-active="true"]'
            />
            <div ref={navContentRef} className="settings-navigation__items-content">
              {[...new Set(filteredNavigation.map((item) => item.group))].map((group) => (
              <section key={group} className="mb-3.5 last:mb-0" aria-label={group}>
                <h2 className="m-0 mb-1 px-2.5 text-[11px] font-medium tracking-[0.02em] text-[var(--app-subtle-foreground)]">{group}</h2>
                {filteredNavigation.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeSection;

              return (
                <button
                  key={item.id}
                  aria-current={isActive ? "page" : undefined}
                  className="settings-navigation__item"
                  data-active={isActive}
                  data-icon-tone={item.tone}
                  type="button"
                  onClick={() => { setSearchTarget(null); setActiveSection(item.id); }}
                >
                  <Icon aria-hidden="true" size={16} strokeWidth={1.7} />
                  <span>{item.label}</span>
                </button>
              );
                })}
              </section>
            ))}
            {searchResults.length > 0 ? (
              <section className="mt-2 border-t border-[var(--settings-row-divider,var(--app-border))] pt-2.5" aria-label="配置项搜索结果">
                <h2 className="m-0 mb-1.5 px-2.5 text-[11px] font-medium tracking-[0.02em] text-[var(--app-subtle-foreground)]">配置项 · {searchResults.length}</h2>
                {searchResults.map((item) => {
                  const section = SETTINGS_NAVIGATION.find((section) => section.id === item.section)!;
                  const Icon = section.icon;
                  return (
                    <button key={`${item.section}:${item.label}`} type="button"
                      aria-label={`${section.label}：${item.label}`}
                      className="settings-navigation__search-result mb-1 flex w-full items-center justify-between gap-2 rounded-[var(--app-radius-large)] px-2.5 py-2 text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] data-[active=true]:bg-[var(--app-selection)]"
                      data-active={searchTarget?.section === item.section && searchTarget.label === item.label}
                      onClick={() => { setSearchTarget({ ...item }); setActiveSection(item.section); }}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon
                          aria-hidden="true"
                          className="shrink-0 text-[var(--app-muted-foreground)]"
                          data-icon-tone={section.tone}
                          size={15}
                          strokeWidth={1.7}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="shrink-0 rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[11px] leading-tight text-[var(--app-muted-foreground)]">{section.label}</span>
                    </button>
                  );
                })}
              </section>
            ) : null}
            {filteredNavigation.length === 0 && searchResults.length === 0 ? (
              <p className="m-0 px-2 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]" role="status">无匹配的设置</p>
            ) : null}
            </div>
          </div>
        </nav>

        <ResizableDivider
          ariaLabel="调整设置菜单宽度"
          className="settings-navigation-divider"
          direction="from-start"
          collapsible={false}
          defaultSize={240}
          keyboardStep={10}
          liveResizeId="settings-navigation"
          min={SETTINGS_NAVIGATION_WIDTH_RANGE.min}
          max={maximumWidth}
          size={displayedWidth}
          onPreviewResize={(width) => {
            workspaceRef.current?.style.setProperty("--settings-navigation-width", `${width}px`);
          }}
          onCommitResize={setNavigationWidth}
        />

        <div
          ref={contentRef}
          aria-busy={isSwitchingSection || undefined}
          className="settings-content [&_[data-settings-search-highlight]]:rounded-[var(--app-radius)] [&_[data-settings-search-highlight]]:outline-2 [&_[data-settings-search-highlight]]:-outline-offset-2 [&_[data-settings-search-highlight]]:outline-[var(--app-focus-ring)]"
          data-section={renderedSection}
          data-switching={isSwitchingSection ? "true" : undefined}
          onScrollCapture={(event) => {
            if (!active) return;
            const target = event.target;
            if (target instanceof HTMLElement && target.classList.contains("settings-section__body")) {
              sectionScrollTopsRef.current[renderedSection] = target.scrollTop;
            }
          }}
        >
          {isSwitchingSection ? (
            <div className="settings-content__progress" role="progressbar" aria-label="正在切换设置页" />
          ) : null}
          <div
            key={renderedSection}
            className="settings-content__stage"
            data-switching={isSwitchingSection ? "true" : undefined}
          >
            {searchTarget !== null && searchTarget.section === renderedSection && locatedTarget !== searchTarget && ["models", "agents", "mcp", "skills"].includes(renderedSection) ? (
              <p role="status" className="m-0 mb-3 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">选择或创建包含“{searchTarget.label}”的配置后可定位此项{renderedSection === "mcp" ? "，请使用表单视图" : ""}。</p>
            ) : null}
            {renderedSection === "general" ? <GeneralSettings agentClient={agentClient} /> : null}
            {renderedSection === "about" ? <AboutSettings agentClient={agentClient} /> : null}
            {renderedSection === "accounts" ? <AccountSettings agentClient={agentClient} /> : null}
            {renderedSection === "models" ? (
              <ModelsSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "reasoning" ? <ModelReasoningCatalogSettings agentClient={agentClient} /> : null}
            {renderedSection === "agents" ? <AgentTeamSettings agentClient={agentClient} searchTarget={searchTarget} /> : null}
            {renderedSection === "memory" ? <MemorySettings agentClient={agentClient} /> : null}
            {renderedSection === "mcp" ? (
              <McpSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "skills" ? (
              <SkillsSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "plugins" ? <PluginSettings agentClient={agentClient} /> : null}
            {renderedSection === "permissions" ? <PermissionsSettings /> : null}
            {renderedSection === "computer-use" ? <ComputerUseSettings agentClient={agentClient} active={active} /> : null}
            {renderedSection === "browser" ? (
              <BrowserSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "terminal" ? (
              <TerminalSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "voice" ? (
              <VoiceSettings agentClient={agentClient} onOpenModelSettings={() => setActiveSection("models")} />
            ) : null}
            {renderedSection === "sounds" ? <SoundSettings /> : null}
            {renderedSection === "archived" ? (
              <ArchivedConversationsSettings agentClient={agentClient} />
            ) : null}
            {renderedSection === "appearance" ? <AppearanceSettings agentClient={agentClient} /> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
