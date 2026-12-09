// @vitest-environment jsdom

import {
  DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION,
  DEFAULT_MODEL_CATALOG,
  DEFAULT_MODEL_REASONING_RULES,
  type ModelType,
} from "@agent/protocol";
import type { ConfiguredModelDraft } from "./model-provider-state.js";
import { TooltipProvider } from "@agent/ui";
import { act, type ComponentProps, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelClassificationEditor, ModelTagBadges } from "./model-capability-tags.js";
import { ProviderModelList } from "./provider-model-list.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderNode(element: ReactElement): HTMLDivElement {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
  return container;
}

function makeController(
  overrides: Partial<ComponentProps<typeof ProviderModelList>["controller"]> = {},
): ComponentProps<typeof ProviderModelList>["controller"] {
  const defaultModel: ConfiguredModelDraft = {
    capabilities: ["vision", "tools"],
    contextCompression: {
      mode: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.mode,
      percentageThreshold: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.percentageThreshold,
      tokenThreshold: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.tokenThreshold,
    },
    contextWindow: "128K",
    displayName: "GPT-6-Luna",
    id: "m1",
    modelId: "gpt-6-luna",
    modelType: "chat",
    reasoningOptions: [],
  };
  return {
    addModel: vi.fn(),
    configuredModelDrafts: [defaultModel],
    discoverModels: vi.fn().mockResolvedValue(undefined),
    discoveredModels: [],
    draft: {
      apiFormat: "openai-chat-completions",
      apiKey: "sk-test",
      baseUrl: "https://api.example.invalid/v1",
      providerIcon: "auto",
      providerName: "Example",
      providerNote: "",
      providerWebsiteUrl: "",
    },
    editingReasoningModelId: null,
    expandedModelIds: ["m1"],
    hasValidConfiguredModels: true,
    isAnyModelTesting: false,
    isDiscovering: false,
    isGlobalContextCompressionLoaded: true,
    markProviderConfigurationChanged: vi.fn(),
    modelCatalog: DEFAULT_MODEL_CATALOG,
    modelTestResults: {},
    openModelTestDialog: vi.fn(),
    providerSaveState: "idle",
    removeModel: vi.fn(),
    savedProviderModels: [],
    selectedProviderId: "example",
    setConfiguredModelDrafts: vi.fn(),
    setContextWindow: vi.fn(),
    setEditingReasoningModelId: vi.fn(),
    setExpandedModelIds: vi.fn(),
    setModelContextCompression: vi.fn(),
    setModelType: vi.fn(),
    setReasoningOptions: vi.fn(),
    testModelConnection: vi.fn().mockResolvedValue(undefined),
    testableModels: [defaultModel],
    toggleModelCapability: vi.fn(),
    updateDisplayName: vi.fn(),
    updateModelId: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

describe("ModelClassificationEditor", () => {
  it("renders four purpose radio tags without select/combobox controls and switches type", () => {
    const onChangeType = vi.fn();
    const onToggleCapability = vi.fn();
    const host = renderNode(
      <ModelClassificationEditor
        capabilities={["vision"]}
        modelId="gpt-6-luna"
        modelType="chat"
        onChangeType={onChangeType}
        onToggleCapability={onToggleCapability}
      />,
    );

    expect(host.querySelector("select")).toBeNull();
    expect(host.querySelector('[role="combobox"]')).toBeNull();

    const radios = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((btn) => btn.textContent)).toEqual(["对话", "生图", "语音识别", "语音合成"]);
    expect(radios[0]?.getAttribute("aria-checked")).toBe("true");
    expect(radios[1]?.getAttribute("aria-checked")).toBe("false");

    act(() => {
      radios[2]?.click();
    });
    expect(onChangeType).toHaveBeenCalledWith("stt");

    const visionButton = host.querySelector<HTMLButtonElement>('button[data-tone="vision"]')!;
    const toolsButton = host.querySelector<HTMLButtonElement>('button[data-tone="tools"]')!;
    expect(visionButton.getAttribute("aria-pressed")).toBe("true");
    expect(toolsButton.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      toolsButton.click();
    });
    expect(onToggleCapability).toHaveBeenCalledWith("tools");
  });

  it("shows pure-text note when both chat capabilities are disabled and hides capabilities for non-chat models", () => {
    const host = renderNode(
      <ModelClassificationEditor
        capabilities={[]}
        modelId="pure-chat"
        modelType="chat"
        onChangeType={vi.fn()}
        onToggleCapability={vi.fn()}
      />,
    );
    expect(host.textContent).toContain("纯文本对话");

    act(() => {
      root?.render(
        <ModelClassificationEditor
          capabilities={[]}
          modelId="whisper-1"
          modelType="stt"
          onChangeType={vi.fn()}
          onToggleCapability={vi.fn()}
        />,
      );
    });
    expect(host.querySelector('[aria-label*="能力标签"]')).toBeNull();
    expect(host.textContent).not.toContain("纯文本对话");
  });
});

describe("ModelTagBadges", () => {
  it("renders semantic data-tone badges and compact attribute", () => {
    const cases: Array<{
      compact?: boolean;
      expectedTones: string[];
      model: ComponentProps<typeof ModelTagBadges>["model"];
    }> = [
      {
        compact: true,
        expectedTones: ["vision", "tools", "reasoning"],
        model: {
          capabilities: ["vision", "tools"],
          modelId: "gpt-6-luna",
          modelType: "chat",
          reasoningOptions: [{ enabled: true, kind: "effort", value: "medium" }],
        },
      },
      {
        expectedTones: ["muted"],
        model: { capabilities: [], modelId: "pure-text", modelType: "chat" },
      },
      {
        expectedTones: ["image"],
        model: { modelId: "gpt-image-1", modelType: "image" },
      },
      {
        expectedTones: ["stt"],
        model: { modelId: "whisper-1", modelType: "stt" },
      },
      {
        expectedTones: ["tts"],
        model: { modelId: "tts-1", modelType: "tts" },
      },
    ];

    const host = renderNode(
      <div>
        {cases.map((entry, idx) => (
          <div key={idx} data-case={idx}>
            <ModelTagBadges {...(entry.compact ? { compact: true } : {})} model={entry.model} />
          </div>
        ))}
      </div>,
    );

    cases.forEach((entry, idx) => {
      const wrapper = host.querySelector(`[data-case="${idx}"]`)!;
      const group = wrapper.querySelector(".model-tag-group")!;
      expect(group.getAttribute("data-compact")).toBe(entry.compact ? "true" : null);
      const tones = [...wrapper.querySelectorAll(".model-tag-pill")].map((el) => el.getAttribute("data-tone"));
      expect(tones).toEqual(entry.expectedTones);
    });

    const iconOnlyHost = renderNode(
      <ModelTagBadges
        iconOnly
        model={{
          capabilities: ["vision", "tools"],
          modelId: "gpt-6-luna",
          modelType: "chat",
          reasoningOptions: [{ enabled: true, kind: "effort", value: "medium" }],
        }}
      />,
    );
    expect(iconOnlyHost.querySelector(".model-tag-group")?.getAttribute("data-icon-only")).toBe("true");
    const iconOnlyPills = [...iconOnlyHost.querySelectorAll(".model-tag-pill")];
    expect(iconOnlyPills.map(pill => pill.getAttribute("aria-label"))).toEqual(["识图", "工具", "推理"]);
    expect(iconOnlyPills.every(pill => pill.textContent === "")).toBe(true);
  });
});

describe("ProviderModelList", () => {
  it("uses tag bar instead of purpose dropdown and hides reasoning/context controls when modelType is non-chat", () => {
    const setModelType = vi.fn();
    const toggleModelCapability = vi.fn();
    const controller = makeController({ setModelType, toggleModelCapability });

    const host = renderNode(
      <TooltipProvider>
        <ProviderModelList controller={controller} />
      </TooltipProvider>,
    );

    expect(host.querySelector("select")).toBeNull();
    expect(host.querySelector('[role="combobox"][aria-label*="用途"]')).toBeNull();
    expect(host.querySelector('[role="radiogroup"][aria-label="gpt-6-luna的用途"]')).not.toBeNull();
    expect(host.querySelector('input[aria-label="gpt-6-luna的上下文窗口"]')).not.toBeNull();

    const sttRadio = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      .find((btn) => btn.textContent === "语音识别")!;
    act(() => {
      sttRadio.click();
    });
    expect(setModelType).toHaveBeenCalledWith("m1", "stt");

    const visionToggle = host.querySelector<HTMLButtonElement>('button[aria-label="gpt-6-luna 支持识图"]')!;
    act(() => {
      visionToggle.click();
    });
    expect(toggleModelCapability).toHaveBeenCalledWith("m1", "vision");

    const ttsType: ModelType = "tts";
    act(() => {
      root?.render(
        <TooltipProvider>
          <ProviderModelList
            controller={makeController({
              configuredModelDrafts: [
                {
                  ...controller.configuredModelDrafts[0]!,
                  modelId: "tts-1",
                  modelType: ttsType,
                },
              ],
            })}
          />
        </TooltipProvider>,
      );
    });
    expect(host.querySelector('input[aria-label="tts-1的上下文窗口"]')).toBeNull();
    expect(host.querySelector(".settings-model-usage-hint")?.textContent).toContain("语音通话");
  });

  it("derives default classification tags from custom modelCatalog rules when model overrides are unset", () => {
    const baseRule = DEFAULT_MODEL_REASONING_RULES[0]!;
    const customCatalog = {
      ...DEFAULT_MODEL_CATALOG,
      reasoningRules: [
        ...DEFAULT_MODEL_REASONING_RULES,
        {
          ...baseRule,
          id: "custom-stt-rule",
          modelKey: "custom-stt-rule",
          name: "Custom STT",
          matches: ["custom-gateway-speech"],
          modelType: "stt" as const,
        },
        {
          ...baseRule,
          id: "custom-tools-coder",
          modelKey: "custom-tools-coder",
          name: "Custom Coder",
          matches: ["custom-text-coder"],
          modelType: "chat" as const,
          capabilities: ["tools" as const],
        },
      ],
    };

    const sttDraft = {
      contextCompression: {
        mode: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.mode,
        percentageThreshold: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.percentageThreshold,
        tokenThreshold: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION.tokenThreshold,
      },
      contextWindow: "128K",
      displayName: "Speech Gateway",
      id: "m-stt",
      modelId: "custom-gateway-speech",
      reasoningOptions: [],
    };
    const coderDraft = {
      ...sttDraft,
      displayName: "Text Coder",
      id: "m-coder",
      modelId: "custom-text-coder",
    };

    const host = renderNode(
      <TooltipProvider>
        <ProviderModelList
          controller={makeController({
            configuredModelDrafts: [sttDraft, coderDraft],
            expandedModelIds: ["m-stt", "m-coder"],
            modelCatalog: customCatalog,
          })}
        />
      </TooltipProvider>,
    );

    const items = [...host.querySelectorAll(".settings-model-disclosure")];
    const sttItem = items[0]!;
    const coderItem = items[1]!;

    expect([...sttItem.querySelectorAll(".model-tag-pill")].map(el => el.getAttribute("data-tone"))).toEqual(["stt"]);
    expect(sttItem.querySelector('input[aria-label="custom-gateway-speech的上下文窗口"]')).toBeNull();

    expect([...coderItem.querySelectorAll(".model-tag-pill")].map(el => el.getAttribute("data-tone"))).toEqual(["tools"]);
    expect(coderItem.querySelector('input[aria-label="custom-text-coder的上下文窗口"]')).not.toBeNull();
  });
});
