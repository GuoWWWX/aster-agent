// @vitest-environment jsdom

import type { PluginCatalogEntry } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "../../../runtime/index.js";
import {
  ExtensionRegistryProvider,
  useFileViewerExtension,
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

function OfficeViewerProbe(): ReactElement {
  const viewer = useFileViewerExtension("quarterly-report.docx");
  return <div data-testid="office-viewer-probe">{viewer ? viewer.title : "DISABLED"}</div>;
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
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("PluginSettings & ExternalControl relocation", () => {
  it("defaults to Installed tab showing builtin capabilities (Office, Browser, Computer Use, App Manual) and toggles live Office viewer", async () => {
    const client = new MockAgentClient();
    const toggleSpy = vi.spyOn(client, "setPluginEnabled");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <OfficeViewerProbe />
            <PluginSettings agentClient={client} />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    expect(container.textContent).toContain("已安装 (4)");
    expect(container.textContent).toContain("Office 文档套件（Word / Excel / PPT）");
    expect(container.textContent).toContain("Word .docx");
    expect(container.textContent).toContain("Excel .xlsx");
    expect(container.textContent).toContain("PPT .pptx");
    expect(container.textContent).toContain("托管浏览器控制");
    expect(container.textContent).toContain("桌面控制");
    expect(container.textContent).toContain("应用使用手册");
    expect(container.textContent).not.toContain("外部 Agent 控制接口");
    expect(container.textContent).not.toContain("工作台扩展点");
    expect(container.querySelector('[data-testid="office-viewer-probe"]')?.textContent).toBe(
      "Office 文档预览器",
    );

    act(() => {
      clickButtonByText(container, "查看能力").click();
    });
    expect(container.textContent).toContain("office_read_document");
    expect(container.textContent).toContain("office_write_document");

    const officeSwitch = container.querySelector<HTMLElement>(
      '[aria-label="启用插件 Office 文档套件（Word / Excel / PPT）"]',
    );
    expect(officeSwitch).not.toBeNull();
    await act(async () => {
      officeSwitch?.click();
      await flushPromises();
      await flushPromises();
    });

    expect(toggleSpy).toHaveBeenCalledWith({ enabled: false, pluginId: "builtin.office" });
    expect(container.querySelector('[data-testid="office-viewer-probe"]')?.textContent).toBe(
      "DISABLED",
    );

    const browserJump = clickButtonByText(container, "前往设置");
    act(() => {
      browserJump.click();
    });
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("browser");
  });

  it("unifies theme showcase + install-and-apply alongside skill/tool plugins in Plugin Marketplace and manages extensions", async () => {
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
        <TooltipProvider>
          <PluginSettings agentClient={client} />
        </TooltipProvider>,
      );
      await flushPromises();
    });

    expect(container.textContent).toContain("代码规范助手");

    act(() => {
      clickButtonByText(container, "详情").click();
    });
    expect(container.textContent).toContain("demo.code-style");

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

    act(() => {
      clickButtonByText(container, "插件市场").click();
    });

    expect(container.textContent).toContain("Nord Frost 极地蓝主题");
    expect(container.textContent).toContain("Git 变更与发布检查");

    const themeCategory = clickButtonByText(container, "外观主题");
    act(() => {
      themeCategory.click();
    });
    expect(container.textContent).toContain("Nord Frost 极地蓝主题");
    expect(container.textContent).not.toContain("Git 变更与发布检查");

    act(() => {
      clickButtonByText(container, "查看详情").click();
    });
    await act(async () => {
      await flushPromises();
    });

    expect(document.body.textContent).toContain("工作台界面效果预览");
    expect(document.body.textContent).toContain("主题核心色板");

    await act(async () => {
      clickButtonByText(document, "安装并应用").click();
      await flushPromises();
    });

    expect(installSpy).toHaveBeenCalledWith({ catalogId: "aster.theme.nord-frost" });
    expect(useWorkbenchUiStore.getState().themeId).toBe("aster.theme.nord-frost:nord-frost");
    expect(useWorkbenchUiStore.getState().themeMode).toBe("dark");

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
      clickButtonByText(container, "安装").click();
      await flushPromises();
    });

    expect(installSpy).toHaveBeenCalledWith({ catalogId: "aster.skill.git-release-assistant" });
    act(() => {
      clickButtonByText(container, "配置").click();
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
    expect(container.textContent).toContain("已安装 (5)");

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
    expect(container.textContent).toContain("已安装 (6)");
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
});
