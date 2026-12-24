// @vitest-environment jsdom

import {
  DEFAULT_USAGE_TELEMETRY_CONFIG,
  USAGE_TELEMETRY_PLUGIN_ID,
  type PluginCatalogEntry,
} from "@agent/protocol";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { domMax, LazyMotion } from "motion/react";
import { act, type ReactElement } from "react";
import { useApplicationSettingsStore } from "../../../stores/application-settings-store.js";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import officeLogo from "./brand-assets/office.svg";
import {
  ExtensionRegistryProvider,
  useFileViewerExtension,
  usePluginConfig,
} from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { GeneralSettings } from "../general/general-settings-page.js";
import { PluginSettings } from "./plugin-settings-page.js";

let root: Root | null = null;

function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function clickButtonByText(rootNode: ParentNode, text: string): HTMLButtonElement {
  const buttons = [...rootNode.querySelectorAll("button")];
  const button =
    buttons.find((candidate) => candidate.textContent?.trim() === text)
    ?? buttons.find((candidate) => candidate.textContent?.includes(text));
  expect(button).toBeDefined();
  return button as HTMLButtonElement;
}

function findPluginCard(rootNode: ParentNode, pluginName: string): HTMLElement {
  const cards = [...rootNode.querySelectorAll<HTMLElement>('[data-plugin-card="true"]')];
  const card = cards.find((candidate) => candidate.textContent?.includes(pluginName));
  expect(card).toBeDefined();
  return card as HTMLElement;
}

function OfficeViewerProbe(): ReactElement {
  const viewer = useFileViewerExtension("quarterly-report.docx");
  const pdf = useFileViewerExtension("quarterly-report.PDF");
  return <>
    <div data-testid="office-viewer-probe">{viewer ? viewer.title : "DISABLED"}</div>
    <div data-testid="pdf-viewer-probe">{pdf?.id ?? "DISABLED"}</div>
  </>;
}

function createSampleSkillPlugin(): PluginCatalogEntry {
  return {
    author: "Demo Team",
    contentHash: "a".repeat(64),
    description: "提供工程代码规范检查技能",
    enabled: true,
    id: "demo.code-style",
    keywords: ["lint", "style"],
    mcpCount: 0,
    name: "代码规范助手",
    skillCount: 1,
    source: { kind: "local" },
    templateCount: 0,
    themeCount: 0,
    themes: [],
    trustTier: "local",
    updatedAt: "2026-04-12T00:00:00.000Z",
    version: "1.2.0",
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({
    activeActivity: "settings",
    pluginCatalogRevision: 0,
    settingsSection: "plugins",
    themeId: null,
    themeMode: "light",
  });
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("PluginSettings & ExternalControl relocation", () => {
  it("defaults to Installed tab showing builtin capabilities, opens detail & inline config views, and toggles live Office viewer", async () => {
    const client = new MockAgentClient();
    const toggleSpy = vi.spyOn(client, "setPluginEnabled");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <ExtensionRegistryProvider agentClient={client}>
            <TooltipProvider>
              <MessageViewport />
              <OfficeViewerProbe />
              <PluginSettings agentClient={client} />
            </TooltipProvider>
          </ExtensionRegistryProvider>
        </LazyMotion>,
      );
      await flushPromises();
    });

    act(() => clickButtonByText(container, "默认打开方式").click());
    const csv = container.querySelector<HTMLSelectElement>('[aria-label="CSV 默认查看器"]')!;
    expect(csv.value).toBe("");
    expect(container.querySelectorAll("select[aria-label$='默认查看器']").length).toBeGreaterThanOrEqual(5);
    for (const value of ["@host", "builtin.office.csv", ""]) {
      act(() => {
        csv.value = value;
        csv.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(useApplicationSettingsStore.getState().fileViewerDefaults[".csv"] ?? "").toBe(value);
    }
    act(() => clickButtonByText(container, "已安装").click());
    expect(container.textContent).toContain("已安装 (7)");
    const logos = [...container.querySelectorAll<HTMLImageElement>(".plugin-installed-row .plugin-brand-icon img")];
    expect(new Set(logos.map(image => image.getAttribute("src"))).size).toBe(7);
    expect(container.querySelector('[data-plugin-id="builtin.office"] .plugin-brand-icon img')?.getAttribute("src")).toBe(officeLogo);
    expect(container.textContent).toContain("预览组件库");
    expect(container.textContent).toContain("用量与性能监控");
    expect(container.textContent).toContain("Office 文档套件（Word / Excel / PPT / PDF）");
    expect(container.textContent).toContain("Word .docx");
    expect(container.textContent).toContain("Excel .xlsx");
    expect(container.textContent).toContain("PPT .pptx");
    const badges = [...container.querySelectorAll(".plugin-format-pill")].map(item => item.textContent);
    expect(badges).toEqual(["Word .docx", "Excel .xlsx", "PPT .pptx", "PDF .pdf"]);
    expect(container.querySelector('[data-testid="pdf-viewer-probe"]')?.textContent).toBe("builtin.office.pdf");
    expect(container.textContent).toContain("托管浏览器控制");
    expect(container.textContent).toContain("桌面控制");
    expect(container.textContent).toContain("交互式侧边终端");
    expect(container.textContent).toContain("应用使用手册");
    expect(container.textContent).not.toContain("外部 Agent 控制接口");
    expect(container.textContent).not.toContain("工作台扩展点");
    expect(container.querySelector('[data-testid="office-viewer-probe"]')?.textContent).toBe(
      "Office 文档预览器",
    );

    await act(async () => {
      findPluginCard(container, "Office 文档套件").click();
      await flushPromises();
    });
    expect(container.textContent).toContain("builtin.office");
    expect(container.querySelector(".plugin-detail-hero .plugin-brand-icon img")?.getAttribute("src")).toBe(officeLogo);
    expect(container.textContent).toContain("office_read_document");
    expect(container.textContent).toContain("PDF .pdf");
    expect(container.textContent).toContain("按页提取");
    expect(container.textContent).toContain("office_write_document");
    expect(container.querySelector("#plugin-detail-config")).toBeNull();
    expect(container.textContent).not.toContain("无需额外参数或密钥配置");
    expect(container.textContent).toContain("插件介绍与使用说明");

    act(() => {
      clickButtonByText(container, "返回已安装").click();
    });

    const officeSwitch = container.querySelector<HTMLElement>(
      '[aria-label="启用插件 Office 文档套件（Word / Excel / PPT / PDF）"]',
    );
    expect(officeSwitch).not.toBeNull();
    await act(async () => {
      officeSwitch?.click();
      await flushPromises();
      await flushPromises();
    });

    expect(toggleSpy).toHaveBeenCalledWith({ enabled: false, pluginId: "builtin.office" });
    expect(container.querySelector('[data-testid="pdf-viewer-probe"]')?.textContent).toBe("DISABLED");
    expect(container.querySelector('[data-testid="office-viewer-probe"]')?.textContent).toBe(
      "DISABLED",
    );

    await act(async () => {
      clickButtonByText(findPluginCard(container, "托管浏览器控制"), "配置").click();
      await flushPromises();
      await flushPromises();
    });
    expect(container.textContent).toContain("默认搜索引擎");
    expect(container.textContent).toContain("下载目录");
    expect(container.textContent).toContain("清除浏览数据");
    const browserConfigEl = container.querySelector("#plugin-detail-config");
    const browserIntroHeading = [...container.querySelectorAll("h3")].find((el) =>
      el.textContent?.includes("插件介绍与使用说明"),
    );
    expect(browserConfigEl).not.toBeNull();
    expect(browserIntroHeading).toBeDefined();
    if (browserConfigEl && browserIntroHeading) {
      expect(browserConfigEl.compareDocumentPosition(browserIntroHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    act(() => {
      clickButtonByText(container, "返回已安装").click();
    });

    await act(async () => {
      clickButtonByText(findPluginCard(container, "桌面控制"), "配置").click();
      await flushPromises();
      await flushPromises();
    });
    expect(container.textContent).toContain("启用电脑控制");
    expect(container.textContent).toContain("软件授权模式");
    expect(container.textContent).toContain("管理员模式");

    act(() => {
      clickButtonByText(container, "打开独立设置页").click();
    });
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("computer-use");

    act(() => {
      clickButtonByText(container, "返回已安装").click();
    });

    await act(async () => {
      clickButtonByText(findPluginCard(container, "交互式侧边终端"), "配置").click();
      await flushPromises();
      await flushPromises();
    });
    expect(container.textContent).toContain("builtin.terminal");
    expect(container.textContent).toContain("默认 Shell");
    expect(container.textContent).toContain("字体预设");
    expect(container.textContent).toContain("效果预览");

    act(() => {
      clickButtonByText(container, "打开独立设置页").click();
    });
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("terminal");
  });

  it("includes builtin and installed plugins in Marketplace, opens unified detail/config views, and installs themes & skills", async () => {
    const client = new MockAgentClient();
    const skillPlugin = createSampleSkillPlugin();
    const baseBuiltins = await client.listPlugins();
    vi.spyOn(client, "listPlugins").mockResolvedValue([...baseBuiltins, skillPlugin]);
    const installSpy = vi.spyOn(client, "installMarketplacePlugin");
    const reloadSpy = vi.spyOn(client, "reloadPlugins").mockResolvedValue([...baseBuiltins, skillPlugin]);
    const openDirSpy = vi.spyOn(client, "openPluginDirectory").mockResolvedValue();
    const uninstallSpy = vi.spyOn(client, "uninstallPlugin");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <PluginSettings agentClient={client} />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flushPromises();
    });

    expect(container.textContent).toContain("代码规范助手");

    await act(async () => {
      findPluginCard(container, "代码规范助手").click();
      await flushPromises();
    });
    expect(container.textContent).toContain("demo.code-style");
    act(() => {
      clickButtonByText(container, "返回已安装").click();
    });

    await act(async () => {
      clickButtonByText(container, "打开目录").click();
      clickButtonByText(container, "重新扫描").click();
      await flushPromises();
    });
    expect(openDirSpy).toHaveBeenCalledTimes(1);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    const uninstallButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="卸载插件 代码规范助手"]',
    );
    expect(uninstallButton).not.toBeNull();
    await act(async () => {
      uninstallButton?.click();
      await flushPromises();
    });
    expect(uninstallSpy).toHaveBeenCalledWith({ pluginId: "demo.code-style" });
    expect(container.textContent).toContain("暂无扩展插件");

    // Re-include custom installed plugin for unified marketplace verification
    vi.spyOn(client, "listPlugins").mockResolvedValue([...baseBuiltins, skillPlugin]);
    await act(async () => {
      clickButtonByText(container, "重新扫描").click();
      await flushPromises();
    });

    act(() => {
      clickButtonByText(container, "插件市场").click();
    });

    // Marketplace shows built-ins, installed third-party plugins, and marketplace items together
    expect(container.textContent).toContain("Office 文档套件（Word / Excel / PPT / PDF）");
    expect(container.textContent).toContain("托管浏览器控制");
    expect(container.textContent).toContain("桌面控制");
    expect(container.textContent).toContain("交互式侧边终端");
    expect(container.textContent).toContain("应用使用手册");
    expect(container.textContent).toContain("代码规范助手");
    expect(container.querySelector('.plugin-market-card[data-plugin-id="builtin.office"] .plugin-brand-icon img')?.getAttribute("src")).toBe(officeLogo);
    expect(container.textContent).toContain("Nord Frost 极地蓝主题");
    expect(container.textContent).toContain("Git 变更与发布检查");

    act(() => {
      clickButtonByText(container, "系统内置").click();
    });
    expect(container.textContent).toContain("Office 文档套件（Word / Excel / PPT / PDF）");
    expect(container.textContent).toContain("交互式侧边终端");
    expect(container.textContent).not.toContain("Nord Frost 极地蓝主题");

    act(() => {
      clickButtonByText(container, "全部").click();
      clickButtonByText(container, "仅看已安装").click();
    });
    expect(container.textContent).toContain("代码规范助手");
    expect(container.textContent).toContain("Office 文档套件（Word / Excel / PPT / PDF）");
    expect(container.textContent).not.toContain("Git 变更与发布检查");

    act(() => {
      clickButtonByText(container, "仅看已安装").click();
      clickButtonByText(container, "外观主题").click();
    });
    expect(container.textContent).toContain("Nord Frost 极地蓝主题");
    expect(container.textContent).not.toContain("Git 变更与发布检查");

    await act(async () => {
      findPluginCard(container, "Nord Frost 极地蓝主题").click();
      await flushPromises();
    });
    expect(container.textContent).toContain("工作台界面效果预览");
    expect(container.textContent).toContain("主题核心色板");

    await act(async () => {
      clickButtonByText(container, "安装并应用").click();
      await flushPromises();
    });

    expect(installSpy).toHaveBeenCalledWith({ catalogId: "aster.theme.nord-frost" });
    expect(useWorkbenchUiStore.getState().themeId).toBe("aster.theme.nord-frost:nord-frost");
    expect(useWorkbenchUiStore.getState().themeMode).toBe("dark");
    expect(container.textContent).toContain("当前使用中");
    expect(container.textContent).toContain("恢复默认浅色");

    act(() => {
      clickButtonByText(container, "恢复默认浅色").click();
    });
    expect(useWorkbenchUiStore.getState().themeId).toBeNull();
    expect(useWorkbenchUiStore.getState().themeMode).toBe("light");

    await act(async () => {
      clickButtonByText(container, "卸载").click();
      await flushPromises();
    });
    expect(container.textContent).toContain("安装并应用");

    act(() => {
      clickButtonByText(container, "返回插件市场").click();
    });

    act(() => {
      clickButtonByText(container, "编程技能").click();
    });
    expect(container.textContent).toContain("Git 变更与发布检查");

    const marketSearch = container.querySelector<HTMLInputElement>('input[aria-label="搜索插件市场"]');
    expect(marketSearch).not.toBeNull();
    act(() => {
      if (marketSearch) setInputValue(marketSearch, "Git 变更");
    });

    await act(async () => {
      clickButtonByText(findPluginCard(container, "Git 变更与发布检查"), "安装").click();
      await flushPromises();
    });

    expect(installSpy).toHaveBeenCalledWith({ catalogId: "aster.skill.git-release-assistant" });
    act(() => {
      clickButtonByText(findPluginCard(container, "Git 变更与发布检查"), "配置").click();
    });
    expect(container.textContent).toContain("插件配置与资源管理");
    expect(container.textContent).toContain("前往 Skill 管理");

    act(() => {
      clickButtonByText(container, "前往 Skill 管理").click();
    });
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("skills");
  });

  it("supports GitHub install and local template creation through the manual install dialog", async () => {
    const client = new MockAgentClient();
    const githubSpy = vi.spyOn(client, "installPluginFromGithub");
    const templateSpy = vi.spyOn(client, "createPluginTemplate");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <PluginSettings agentClient={client} />
        </TooltipProvider>,
      );
      await flushPromises();
    });

    act(() => {
      clickButtonByText(container, "手动安装").click();
    });
    await act(async () => {
      await flushPromises();
    });

    const repoInput = document.querySelector<HTMLInputElement>('input[aria-label="GitHub 仓库地址"]');
    const refInput = document.querySelector<HTMLInputElement>('input[aria-label="分支或标签（可选）"]');
    expect(repoInput).not.toBeNull();

    await act(async () => {
      if (repoInput) setInputValue(repoInput, "aster-dev/sample-suite");
      if (refInput) setInputValue(refInput, "v1.0.0");
      clickButtonByText(document, "从 GitHub 安装").click();
      await flushPromises();
    });

    expect(githubSpy).toHaveBeenCalledWith({ ref: "v1.0.0", repository: "aster-dev/sample-suite" });
    expect(container.textContent).toContain("已安装 (8)");

    act(() => {
      clickButtonByText(container, "手动安装").click();
    });
    await act(async () => {
      await flushPromises();
    });

    const modeTabs = [
      ...document.querySelectorAll(
        '[aria-label="选择手动安装方式"] button, [aria-label="选择手动安装方式"] [role="radio"]',
      ),
    ];
    const templateModeButton = modeTabs.find((item) => item.textContent?.includes("本地模板")) as
      | HTMLButtonElement
      | undefined;
    expect(templateModeButton).toBeDefined();
    act(() => {
      templateModeButton?.click();
    });

    const templateIdInput = document.querySelector<HTMLInputElement>('input[aria-label="新插件 ID"]');
    const templateNameInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="新插件名称"]',
    );
    const templateKindTab = [
      ...document.querySelectorAll(
        '[aria-label="插件模板类型"] button, [aria-label="插件模板类型"] [role="radio"]',
      ),
    ].find((item) => item.textContent?.includes("主题包")) as HTMLButtonElement | undefined;
    expect(templateIdInput).not.toBeNull();
    expect(templateNameInput).not.toBeNull();
    expect(templateKindTab).toBeDefined();

    act(() => {
      if (templateIdInput) setInputValue(templateIdInput, "custom.suite");
      if (templateNameInput) setInputValue(templateNameInput, "自定义主题包");
      templateKindTab?.click();
    });

    await act(async () => {
      clickButtonByText(document, "生成本地模板").click();
      await flushPromises();
    });

    expect(templateSpy).toHaveBeenCalledWith({
      id: "custom.suite",
      name: "自定义主题包",
      template: "theme",
    });
    expect(container.textContent).toContain("已安装 (9)");
  });

  it("renders ExternalControlCard inside GeneralSettings and toggles local control status", async () => {
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <GeneralSettings agentClient={client} />
        </TooltipProvider>,
      );
      await flushPromises();
    });

    const heading = container.querySelector("#external-control-settings-heading");
    expect(heading?.textContent).toContain("外部 Agent 控制接口");
    expect(container.textContent).toContain("Orca");

    const controlSwitch = container.querySelector<HTMLElement>(
      '[aria-label="启用外部 Agent 控制接口"]',
    );
    expect(controlSwitch).not.toBeNull();

    await act(async () => {
      controlSwitch?.click();
      await flushPromises();
    });

    const status = await client.getLocalControlStatus();
    expect(status.running).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.connectionPath).toContain("local-control.json");
  });

  it("displays granular plugin permissions card, pending permission badges, and toggles grants", async () => {
    const client = new MockAgentClient();
    const initialPlugins = await client.listPlugins();
    const communityWithMcp: PluginCatalogEntry = {
      author: "Community Lab",
      contentHash: "c".repeat(64),
      description: "包含技能与本地子进程工具的社区插件",
      enabled: true,
      grantedPermissions: ["skills"],
      id: "community.mcp-runner",
      keywords: ["mcp", "community"],
      mcpCount: 1,
      name: "社区脚本执行器",
      requestedPermissions: ["skills", "mcp:stdio"],
      skillCount: 1,
      source: { kind: "github", ref: "main", repository: "community/mcp-runner" },
      templateCount: 0,
      themeCount: 0,
      themes: [],
      trustTier: "community",
      updatedAt: "2026-04-12T00:00:00.000Z",
      version: "1.0.0",
    };
    vi.spyOn(client, "listPlugins").mockResolvedValue([...initialPlugins, communityWithMcp]);
    const setPermissionsSpy = vi
      .spyOn(client, "setPluginPermissions")
      .mockImplementation((input) =>
        Promise.resolve({
          ...communityWithMcp,
          grantedPermissions: [...input.grantedPermissions],
        }),
      );

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <ExtensionRegistryProvider agentClient={client}>
            <TooltipProvider>
              <MessageViewport />
              <PluginSettings agentClient={client} />
            </TooltipProvider>
          </ExtensionRegistryProvider>
        </LazyMotion>,
      );
      await flushPromises();
    });

    const card = findPluginCard(container, "社区脚本执行器");
    expect(card.textContent).toContain("待授权 1 项权限");

    await act(async () => {
      findPluginCard(container, "社区脚本执行器").click();
      await flushPromises();
    });
    expect(container.textContent).toContain("权限与安全边界");
    expect(container.textContent).toContain("社区插件（受限）");
    expect(container.textContent).toContain("未授权 · 已拦截");

    const stdioSwitch = container.querySelector<HTMLElement>(
      '[aria-label="授权插件 社区脚本执行器 权限 本地子进程（mcp:stdio）"]',
    );
    expect(stdioSwitch).not.toBeNull();
    expect(stdioSwitch?.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      stdioSwitch?.click();
      await flushPromises();
    });

    expect(setPermissionsSpy).toHaveBeenCalledWith({
      grantedPermissions: ["skills", "mcp:stdio"],
      pluginId: "community.mcp-runner",
    });
    expect(
      container
        .querySelector('[aria-label="授权插件 社区脚本执行器 权限 本地子进程（mcp:stdio）"]')
        ?.getAttribute("aria-checked"),
    ).toBe("true");
    expect(container.textContent).not.toContain("未授权 · 已拦截");
  });

  it("renders declarative configSchema above screenshot gallery and Markdown readme for Route B code-tool plugins", async () => {
    const client = new MockAgentClient();
    const setConfigSpy = vi.spyOn(client, "setPluginConfig");
    await client.createPluginTemplate({
      id: "demo.code-tool",
      name: "智能巡检工具",
      template: "code-tool",
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <PluginSettings agentClient={client} />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flushPromises();
    });

    await act(async () => {
      clickButtonByText(findPluginCard(container, "智能巡检工具"), "配置").click();
      await flushPromises();
      await flushPromises();
    });

    // Config section renders above intro & runtime sections.
    const configSection = container.querySelector("#plugin-detail-config");
    const screenshotBtn = container.querySelector('button[aria-label="预览插件效果图：插件能力示意图"]');
    expect(configSection).not.toBeNull();
    expect(screenshotBtn).not.toBeNull();
    if (configSection && screenshotBtn) {
      expect(configSection.compareDocumentPosition(screenshotBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(container.textContent).toContain("原生代码工具插件示例文档");
    expect(container.textContent).toContain("plugin__demo_code-tool__echo_status");

    const prefixInput = container.querySelector<HTMLInputElement>('input[aria-label="输出前缀"]');
    expect(prefixInput?.value).toBe("Hello");
    const cleanSaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="已保存"]');
    expect(cleanSaveBtn?.disabled).toBe(true);
    expect(cleanSaveBtn?.getAttribute("data-dirty")).toBe("false");
    act(() => {
      if (prefixInput) setInputValue(prefixInput, "Aster");
    });
    const dirtySaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存配置"]');
    expect(dirtySaveBtn?.disabled).toBe(false);
    expect(dirtySaveBtn?.getAttribute("data-dirty")).toBe("true");
    await act(async () => {
      dirtySaveBtn?.click();
      await flushPromises();
    });

    expect(setConfigSpy).toHaveBeenCalledWith({
      config: { greetingPrefix: "Aster", includeTimestamp: true },
      pluginId: "demo.code-tool",
    });
    expect(container.textContent).toContain("已保存并生效");
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="已保存"]')?.getAttribute("data-dirty")).toBe("false");
  });

  it("opens inline configuration for builtin.usage-telemetry and updates live extension config on save", async () => {
    const client = new MockAgentClient();
    const setConfigSpy = vi.spyOn(client, "setPluginConfig");

    function TelemetryConfigProbe(): ReactElement {
      const config = usePluginConfig(USAGE_TELEMETRY_PLUGIN_ID);
      return (
        <span data-testid="telemetry-latency-flag">
          {String(config?.showFirstTokenLatency ?? "unset")}
        </span>
      );
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <ExtensionRegistryProvider agentClient={client}>
            <TooltipProvider>
              <MessageViewport />
              <TelemetryConfigProbe />
              <PluginSettings agentClient={client} />
            </TooltipProvider>
          </ExtensionRegistryProvider>
        </LazyMotion>,
      );
      await flushPromises();
    });

    await act(async () => {
      clickButtonByText(findPluginCard(container, "用量与性能监控"), "配置").click();
      await flushPromises();
      await flushPromises();
    });

    expect(container.textContent).toContain(USAGE_TELEMETRY_PLUGIN_ID);
    const latencySwitch = container.querySelector<HTMLElement>('[aria-label="行内显示首字耗时"]');
    expect(latencySwitch?.getAttribute("aria-checked")).toBe("false");

    act(() => {
      latencySwitch?.click();
    });

    const dirtySaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存配置"]');
    expect(dirtySaveBtn?.disabled).toBe(false);

    await act(async () => {
      dirtySaveBtn?.click();
      await flushPromises();
    });

    expect(setConfigSpy).toHaveBeenCalledWith({
      config: {
        ...DEFAULT_USAGE_TELEMETRY_CONFIG,
        showFirstTokenLatency: true,
      },
      pluginId: USAGE_TELEMETRY_PLUGIN_ID,
    });
    expect(container.querySelector('[data-testid="telemetry-latency-flag"]')?.textContent).toBe("true");
  });
});
