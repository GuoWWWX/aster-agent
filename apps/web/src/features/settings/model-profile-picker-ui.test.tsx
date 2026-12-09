// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import type { ContextCompressionThreshold, ModelProfile } from "@agent/protocol";

import { GlobalDefaultModelPicker } from "./models/context-compression-settings.js";
import { ModelProfilePicker } from "./model-profile-picker.js";

const DEFAULT_THRESHOLD: ContextCompressionThreshold = {
  mode: "percentage",
  percentageThreshold: 85,
  tokenThreshold: 64_000,
};

function makeModel({
  authentication,
  capabilities,
  displayName,
  modelId,
  modelType,
  providerId,
  providerName,
}: {
  authentication?: ModelProfile["providerAuthentication"];
  capabilities?: ModelProfile["capabilities"];
  displayName: string;
  modelId: string;
  modelType?: ModelProfile["modelType"];
  providerId: string;
  providerName: string;
}): ModelProfile {
  return {
    ...(capabilities === undefined ? {} : { capabilities }),
    connectionStatus: "healthy",
    connectionStatusUpdatedAt: null,
    contextWindow: 128_000,
    displayName,
    lastSuccessfulAt: null,
    modelId,
    ...(modelType === undefined ? {} : { modelType }),
    providerApiFormat: "openai-responses",
    ...(authentication === undefined ? {} : { providerAuthentication: authentication }),
    providerBaseUrl: "https://api.example.invalid/v1",
    providerId,
    providerName,
    reasoningOptions: [],
  };
}

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

async function renderPicker({
  models,
  selectedModelId,
  selectedProviderId,
}: {
  models: readonly ModelProfile[];
  selectedModelId: string | null;
  selectedProviderId: string | null;
}): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <TooltipProvider>
        <ModelProfilePicker
          ariaLabel="对话模型列表"
          className="model-profile-picker--conversation"
          defaultContextCompression={DEFAULT_THRESHOLD}
          models={models}
          providerFilter
          selectedModelId={selectedModelId}
          selectedProviderId={selectedProviderId}
          trigger={
            <button aria-label="选择模型" type="button">
              {selectedModelId ?? "未选择"}
            </button>
          }
          onSelect={() => undefined}
        />
      </TooltipProvider>,
    );
    await Promise.resolve();
  });
  return container;
}

describe("ModelProfilePicker UI", () => {
  it("embeds the sort icon button inside the search field and sorts models", async () => {
    const models = [
      makeModel({
        displayName: "Beta Model",
        modelId: "beta",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        displayName: "Alpha Model",
        modelId: "alpha",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
    ];
    const container = await renderPicker({
      models,
      selectedModelId: "alpha",
      selectedProviderId: "openai",
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="选择模型"]')?.click();
      await Promise.resolve();
    });

    const searchField = document.querySelector(".model-profile-picker__search");
    expect(searchField).not.toBeNull();
    expect(document.querySelector(".model-profile-picker__toolbar-divider")).toBeNull();

    const sortButton = searchField?.querySelector<HTMLButtonElement>('button[aria-label^="排序："]');
    expect(sortButton).not.toBeNull();
    expect(sortButton?.dataset.active).toBe("false");

    const modelLabelsBefore = [
      ...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong'),
    ].map((node) => node.textContent);
    expect(modelLabelsBefore).toEqual(["Beta Model", "Alpha Model"]);

    await act(async () => {
      sortButton?.click();
      await Promise.resolve();
    });

    const descItem = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
      .find((node) => node.textContent?.includes("名称 Z-A"));
    expect(descItem).toBeDefined();

    await act(async () => {
      descItem?.click();
      await Promise.resolve();
    });

    const sortButtonAfterDesc = document.querySelector<HTMLButtonElement>(
      '.model-profile-picker__search button[aria-label="排序：名称 Z-A"]',
    );
    expect(sortButtonAfterDesc?.dataset.active).toBe("true");
    expect(
      [...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong')]
        .map((node) => node.textContent),
    ).toEqual(["Beta Model", "Alpha Model"]);

    await act(async () => {
      sortButtonAfterDesc?.click();
      await Promise.resolve();
    });

    const ascItem = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
      .find((node) => node.textContent?.includes("名称 A-Z"));
    expect(ascItem).toBeDefined();

    await act(async () => {
      ascItem?.click();
      await Promise.resolve();
    });

    expect(
      [...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong')]
        .map((node) => node.textContent),
    ).toEqual(["Alpha Model", "Beta Model"]);
    expect(
      document.querySelector<HTMLButtonElement>(
        '.model-profile-picker__search button[aria-label="排序：名称 A-Z"]',
      )?.dataset.active,
    ).toBe("true");
  });

  it("groups account and API-key providers in the dropdown and switches between groups", async () => {
    const models = [
      makeModel({
        displayName: "GPT-6-Luna",
        modelId: "gpt-6-luna",
        providerId: "openai-api",
        providerName: "OpenAI API",
      }),
      makeModel({
        authentication: "chatgpt",
        displayName: "GPT-5-Codex",
        modelId: "gpt-5-codex",
        providerId: "chatgpt-account",
        providerName: "ChatGPT",
      }),
    ];
    const container = await renderPicker({
      models,
      selectedModelId: "gpt-6-luna",
      selectedProviderId: "openai-api",
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="选择模型"]')?.click();
      await Promise.resolve();
    });

    const providerSelect = document.querySelector<HTMLButtonElement>('[aria-label="筛选供应商"]');
    expect(providerSelect).not.toBeNull();

    await act(async () => {
      providerSelect?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await Promise.resolve();
    });

    const groupLabels = [...document.querySelectorAll('[data-slot="select-label"]')]
      .map((node) => node.textContent);
    expect(groupLabels).toEqual(["账号登录", "API Key"]);
    expect(document.querySelectorAll('[data-slot="select-separator"]')).toHaveLength(1);

    const chatGptOption = [...document.querySelectorAll<HTMLElement>('[data-slot="select-item"]')]
      .find((node) => node.textContent?.includes("ChatGPT"));
    expect(chatGptOption).toBeDefined();

    await act(async () => {
      chatGptOption?.click();
      await Promise.resolve();
    });

    expect(
      [...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong')]
        .map((node) => node.textContent),
    ).toEqual(["GPT-5-Codex"]);

    await act(async () => {
      providerSelect?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await Promise.resolve();
    });

    const openAiOption = [...document.querySelectorAll<HTMLElement>('[data-slot="select-item"]')]
      .find((node) => node.textContent?.includes("OpenAI API"));
    expect(openAiOption).toBeDefined();

    await act(async () => {
      openAiOption?.click();
      await Promise.resolve();
    });

    expect(
      [...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong')]
        .map((node) => node.textContent),
    ).toEqual(["GPT-6-Luna"]);
  });

  it("omits empty account group and separator when only API-key providers exist", async () => {
    const models = [
      makeModel({
        displayName: "GPT-6-Luna",
        modelId: "gpt-6-luna",
        providerId: "openai-api",
        providerName: "OpenAI API",
      }),
    ];
    const container = await renderPicker({
      models,
      selectedModelId: "gpt-6-luna",
      selectedProviderId: "openai-api",
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="选择模型"]')?.click();
      await Promise.resolve();
    });

    const providerSelect = document.querySelector<HTMLButtonElement>('[aria-label="筛选供应商"]');
    await act(async () => {
      providerSelect?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await Promise.resolve();
    });

    const groupLabels = [...document.querySelectorAll('[data-slot="select-label"]')]
      .map((node) => node.textContent);
    expect(groupLabels).toEqual(["API Key"]);
    expect(document.querySelectorAll('[data-slot="select-separator"]')).toHaveLength(0);
  });

  it("excludes stt/tts/image models from chat list, shows capability tags, and filters by tag keywords", async () => {
    const models = [
      makeModel({
        capabilities: ["vision", "tools"],
        displayName: "Vision+Tool Chat",
        modelId: "gpt-4o",
        modelType: "chat",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        capabilities: [],
        displayName: "Pure Chat",
        modelId: "pure-text",
        modelType: "chat",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        displayName: "Whisper",
        modelId: "whisper-1",
        modelType: "stt",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        displayName: "TTS",
        modelId: "tts-1",
        modelType: "tts",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        displayName: "Image",
        modelId: "gpt-image-1",
        modelType: "image",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
    ];
    const container = await renderPicker({
      models,
      selectedModelId: "gpt-4o",
      selectedProviderId: "openai",
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="选择模型"]')?.click();
      await Promise.resolve();
    });

    const visibleLabels = [
      ...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong'),
    ].map((node) => node.textContent);
    expect(visibleLabels).toEqual(["Vision+Tool Chat", "Pure Chat"]);

    const firstOption = document.querySelector('[aria-label="对话模型列表"] [role="option"]')!;
    const pills = [...firstOption.querySelectorAll(".model-tag-pill")];
    expect(pills.map(node => node.getAttribute("data-tone"))).toEqual(["vision", "tools"]);
    expect(pills.map(node => node.getAttribute("aria-label"))).toEqual(["识图", "工具"]);
    expect(pills.every(node => node.textContent === "")).toBe(true);

    const searchInput = document.querySelector<HTMLInputElement>('input[aria-label="搜索模型"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchInput, "纯对话");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
    });

    const filteredLabels = [
      ...document.querySelectorAll('[aria-label="对话模型列表"] [role="option"] strong'),
    ].map((node) => node.textContent);
    expect(filteredLabels).toEqual(["Pure Chat"]);
  });

  it("renders single-line global default model trigger and embeds expand/collapse inside the search field", async () => {
    const models = [
      makeModel({
        displayName: "GPT-6-Luna",
        modelId: "gpt-6-luna",
        providerId: "openai",
        providerName: "OpenAI API",
      }),
      makeModel({
        displayName: "DeepSeek Chat",
        modelId: "deepseek-chat",
        providerId: "deepseek",
        providerName: "DeepSeek",
      }),
    ];
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <GlobalDefaultModelPicker
            defaultContextCompression={DEFAULT_THRESHOLD}
            disabled={false}
            models={models}
            selectedModelId="gpt-6-luna"
            selectedProviderId="openai"
            onSelect={() => undefined}
          />
        </TooltipProvider>,
      );
      await Promise.resolve();
    });

    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="选择默认模型"]');
    expect(trigger?.querySelector(".settings-global-model__selection")?.textContent).toBe("OpenAI API · GPT-6-Luna");
    expect(trigger?.querySelector("small")).toBeNull();

    await act(async () => {
      trigger?.click();
      await Promise.resolve();
    });

    const searchField = document.querySelector(".model-profile-picker__search");
    expect(searchField).not.toBeNull();
    const collapseAllButton = searchField?.querySelector<HTMLButtonElement>(
      'button[aria-label="全部收起供应商模型"]',
    );
    expect(collapseAllButton).not.toBeNull();
    expect(document.querySelectorAll(".model-profile-picker__toolbar > button")).toHaveLength(0);

    await act(async () => {
      collapseAllButton?.click();
      await Promise.resolve();
    });

    const expandAllButton = searchField?.querySelector<HTMLButtonElement>(
      'button[aria-label="全部展开供应商模型"]',
    );
    expect(expandAllButton).not.toBeNull();
    expect(document.querySelectorAll('[aria-label="默认模型列表"] [role="option"]')).toHaveLength(0);

    await act(async () => {
      expandAllButton?.click();
      await Promise.resolve();
    });

    expect(
      searchField?.querySelector<HTMLButtonElement>('button[aria-label="全部收起供应商模型"]'),
    ).not.toBeNull();
    expect(document.querySelectorAll('[aria-label="默认模型列表"] [role="option"]')).toHaveLength(2);
  });
});
