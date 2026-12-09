// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { modelReasoningOptionKey, type ModelReasoningOption } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { ConversationReasoningControl } from "./conversation-reasoning-control.js";

const LUNA_OPTIONS: ModelReasoningOption[] = [
  { kind: "effort", value: "none", enabled: true },
  { kind: "effort", value: "low", enabled: true },
  { kind: "effort", value: "medium", enabled: true },
  { kind: "effort", value: "high", enabled: true },
  { kind: "effort", value: "xhigh", enabled: true },
  { kind: "effort", value: "max", enabled: true },
];

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("PointerEvent", TestPointerEvent);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderControl(
  selectedKey = "auto",
  onValueChange = vi.fn<(key: string) => void>(),
) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <TooltipProvider>
        <ConversationReasoningControl
          disabled={false}
          fallbackOption={null}
          modelId="gpt-6-luna"
          options={LUNA_OPTIONS}
          selectedKey={selectedKey}
          onValueChange={onValueChange}
        />
      </TooltipProvider>,
    );
  });
  const trigger = container.querySelector<HTMLButtonElement>(
    ".conversation-workspace__reasoning-trigger",
  );
  if (trigger === null) {
    throw new Error("Expected reasoning trigger button to render");
  }
  act(() => {
    trigger.click();
  });
  return { container, onValueChange };
}

it("renders the slider track, range, canvas energy field, and clickable scale buttons", () => {
  renderControl();

  const track = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-track");
  const range = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-range");
  const canvas = range?.querySelector<HTMLCanvasElement>("canvas");
  const scaleButtons = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-scale button"),
  ];

  expect(track).not.toBeNull();
  expect(range).not.toBeNull();
  expect(canvas).not.toBeNull();
  expect(scaleButtons.map((button) => button.textContent)).toEqual([
    "自动",
    "无",
    "低",
    "中",
    "高",
    "极高",
    "最高",
  ]);
  expect(scaleButtons[0]?.classList.contains("is-selected")).toBe(true);
});

it("previews smoothly on pointer drag and commits once on pointer release", () => {
  const { onValueChange } = renderControl("auto");

  const slider = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-slider");
  const track = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-track");
  const range = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-range");
  const thumb = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-thumb");
  const control = track?.parentElement;

  if (slider === null || control == null || range === null || thumb === null) {
    throw new Error("Expected slider elements to render inside popover");
  }

  vi.spyOn(control, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 200,
    bottom: 32,
    width: 200,
    height: 32,
    toJSON: () => ({}),
  });

  act(() => {
    control.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 30,
      pointerId: 1,
    }));
  });

  expect(slider.getAttribute("data-dragging")).toBe("true");
  expect(onValueChange).not.toHaveBeenCalled();

  act(() => {
    window.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      clientX: 100,
      pointerId: 1,
    }));
  });

  expect(range.style.width).toBe("50%");
  expect(thumb.style.insetInlineStart).toBe("calc(8px + 0.5 * (100% - 16px))");
  expect(onValueChange).not.toHaveBeenCalled();

  act(() => {
    window.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true,
      button: 0,
      clientX: 192,
      pointerId: 1,
    }));
  });

  expect(slider.getAttribute("data-dragging")).toBeNull();
  expect(onValueChange).toHaveBeenCalledTimes(1);
  expect(onValueChange).toHaveBeenCalledWith(
    modelReasoningOptionKey(LUNA_OPTIONS[LUNA_OPTIONS.length - 1]!),
  );
  expect(range.style.width).toBe("100%");
});

it("commits the maximum option and fills the range when clicking the 最高 scale button on gpt-6-luna", () => {
  const { onValueChange } = renderControl("auto");

  const maxButton = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-scale button"),
  ].find((button) => button.textContent === "最高");
  const range = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-range");

  if (maxButton === undefined || range === null) {
    throw new Error("Expected 最高 scale button and range element");
  }

  act(() => {
    maxButton.click();
  });

  expect(onValueChange).toHaveBeenCalledTimes(1);
  expect(onValueChange).toHaveBeenCalledWith(
    modelReasoningOptionKey(LUNA_OPTIONS[LUNA_OPTIONS.length - 1]!),
  );
  expect(range.style.width).toBe("100%");
  expect(maxButton.classList.contains("is-selected")).toBe(true);
  expect(range.querySelector("canvas")).not.toBeNull();
});

it("syncs purple energy styling across trigger, popover, badge, scale, ticks, and list mode for 最高", () => {
  const maxKey = modelReasoningOptionKey(LUNA_OPTIONS[LUNA_OPTIONS.length - 1]!);
  const { container } = renderControl(maxKey);

  const trigger = container.querySelector<HTMLButtonElement>(".conversation-workspace__reasoning-trigger");
  const popover = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-popover");
  const badge = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-badge");
  const maxButton = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-scale button"),
  ].find((button) => button.textContent === "最高");
  const ticks = [
    ...document.querySelectorAll<HTMLElement>(".conversation-workspace__reasoning-tick"),
  ];
  const modeToggle = document.querySelector<HTMLButtonElement>(
    ".conversation-workspace__reasoning-mode-toggle",
  );

  expect(trigger?.querySelector("svg")).toBeNull();
  expect(trigger?.dataset.energyActive).toBe("true");
  expect(trigger?.dataset.levelActive).toBe("true");
  expect(popover?.dataset.energyActive).toBe("true");
  expect(popover?.dataset.levelActive).toBe("true");
  expect(badge?.textContent).toBe("最高");
  expect(badge?.dataset.energyActive).toBe("true");
  expect(maxButton?.dataset.energyActive).toBe("true");
  expect(ticks).toHaveLength(LUNA_OPTIONS.length + 1);
  expect(ticks[ticks.length - 1]?.dataset.energy).toBe("true");
  expect(ticks[ticks.length - 1]?.dataset.current).toBe("true");

  if (modeToggle === null) {
    throw new Error("Expected mode toggle button");
  }
  act(() => {
    modeToggle.click();
  });

  const maxOption = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-option-list button"),
  ].find((button) => button.textContent === "最高");
  expect(maxOption?.dataset.energyActive).toBe("true");
});

it("applies non-energy active state without purple energy on 低", () => {
  const lowKey = modelReasoningOptionKey(LUNA_OPTIONS[1]!);
  const { container } = renderControl(lowKey);

  const trigger = container.querySelector<HTMLButtonElement>(".conversation-workspace__reasoning-trigger");
  const popover = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-popover");
  const badge = document.querySelector<HTMLElement>(".conversation-workspace__reasoning-badge");
  const lowButton = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-scale button"),
  ].find((button) => button.textContent === "低");
  const modeToggle = document.querySelector<HTMLButtonElement>(
    ".conversation-workspace__reasoning-mode-toggle",
  );

  expect(trigger?.dataset.levelActive).toBe("true");
  expect(trigger?.dataset.energyActive).toBeUndefined();
  expect(popover?.dataset.levelActive).toBe("true");
  expect(popover?.dataset.energyActive).toBeUndefined();
  expect(badge?.textContent).toBe("低");
  expect(badge?.dataset.levelActive).toBe("true");
  expect(badge?.dataset.energyActive).toBeUndefined();
  expect(lowButton?.dataset.levelActive).toBe("true");
  expect(lowButton?.dataset.energyActive).toBeUndefined();

  if (modeToggle === null) {
    throw new Error("Expected mode toggle button");
  }
  act(() => {
    modeToggle.click();
  });

  const lowOption = [
    ...document.querySelectorAll<HTMLButtonElement>(".conversation-workspace__reasoning-option-list button"),
  ].find((button) => button.textContent === "低");
  expect(lowOption?.dataset.levelActive).toBe("true");
  expect(lowOption?.dataset.energyActive).toBeUndefined();
});
