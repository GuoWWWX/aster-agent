// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_AVATAR_PRESETS } from "@agent/protocol";
import { AGENT_AVATAR_PRESET_OPTIONS, FLUFFY_PRESET_VISUALS } from "./agent-character-presets.js";
import { evaluatePresetPlushSdf, samplePlushFeltField } from "./plush-fur-baker.js";

import {
  AGENT_AVATAR_ICON_OPTIONS,
  AgentAvatar,
  SubagentAvatar,
  createSubagentIdenticon,
} from "./agent-avatar.js";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("AgentAvatar", () => {
  it("offers a distinct shared icon catalog", () => {
    expect(AGENT_AVATAR_ICON_OPTIONS).toHaveLength(63);
    expect(new Set(AGENT_AVATAR_ICON_OPTIONS.map((option) => option.id)).size).toBe(63);
    expect(new Set(AGENT_AVATAR_ICON_OPTIONS.map((option) => option.tone)).size).toBeGreaterThan(4);
  });

  it("renders a themeable SVG icon with its visual tone", () => {
    const markup = renderToStaticMarkup(
      <AgentAvatar avatar={{ icon: "bug", kind: "icon" }} size="compact" />,
    );

    expect(markup).toContain("data-tone=\"rose\"");
    expect(markup).toContain("<svg");
    expect(markup).not.toContain("data:image");
  });

  it("renders a built-in character at compact size without an external image", () => {
    const markup = renderToStaticMarkup(<AgentAvatar avatar={{ kind: "preset", preset: "fox" }} size="compact" />);
    expect(markup).toContain('data-avatar-preset="fox"');
    expect(markup).toContain('<svg');
    expect(markup).toContain('viewBox="0 0 64 64"');
    expect(markup).not.toContain('<img');
  });

  it("provides an illustration and localized name for every saved character preset", () => {
    expect(AGENT_AVATAR_PRESET_OPTIONS.map(option => option.id)).toEqual(AGENT_AVATAR_PRESETS);
    for (const preset of AGENT_AVATAR_PRESETS) {
      const markup = renderToStaticMarkup(<AgentAvatar avatar={{ kind: "preset", preset }} />);
      expect(markup).toContain('<svg');
      expect(markup).not.toContain('<animate');
      expect(markup).toContain('fluffy-avatar__eyes');
      expect(markup).toContain('fluffy-avatar__pupil-track');
    }
  });

  it("keeps sidebar/list avatars static by default and tracks pointer gaze only when animated is enabled", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    act(() => {
      root.render(<AgentAvatar avatar={{ kind: "preset", preset: "fox" }} size="large" status="running" />);
    });
    const staticHost = container.querySelector<HTMLElement>('[data-avatar-preset="fox"]')!;
    vi.spyOn(staticHost, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 42, 42));
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, clientY: 220, bubbles: true }));
    });
    expect(staticHost.style.getPropertyValue("--avatar-look-x")).toBe("");

    act(() => {
      root.render(<AgentAvatar animated avatar={{ kind: "preset", preset: "fox" }} size="large" status="running" />);
    });
    const host = container.querySelector<HTMLElement>('[data-avatar-preset="fox"]')!;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 42, 42));

    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, clientY: 220, bubbles: true }));
    });
    expect(Number.parseFloat(host.style.getPropertyValue("--avatar-look-x"))).toBeGreaterThan(0);
    expect(Number.parseFloat(host.style.getPropertyValue("--avatar-look-y"))).toBeGreaterThan(0);

    act(() => {
      root.render(<AgentAvatar animated avatar={{ kind: "preset", preset: "fox" }} size="large" status="sleeping" />);
    });
    expect(host.style.getPropertyValue("--avatar-look-x")).toBe("");
    act(() => root.unmount());
  });

  it("uses a tighter character frame only in the composer toolbar", () => {
    const avatar = { kind: "preset" as const, preset: "orbit" as const };
    expect(renderToStaticMarkup(<AgentAvatar avatar={avatar} size="toolbar" />)).toContain('viewBox="6 6 52 52"');
    expect(renderToStaticMarkup(<AgentAvatar avatar={avatar} size="regular" />)).toContain('viewBox="0 0 64 64"');
    expect(renderToStaticMarkup(<AgentAvatar avatar={{ kind: "preset", preset: "astro" }} size="toolbar" />)).toContain('viewBox="2 3 60 61"');
  });

  it("shades 3D wool-felt volume with felt grain variation and soft edge alpha", () => {
    const visual = FLUFFY_PRESET_VISUALS.orbit;
    const upperLeft = samplePlushFeltField((x, y) => evaluatePresetPlushSdf("orbit", x, y), visual, 24, 24);
    const lowerRight = samplePlushFeltField((x, y) => evaluatePresetPlushSdf("orbit", x, y), visual, 42, 46);
    const outside = samplePlushFeltField((x, y) => evaluatePresetPlushSdf("orbit", x, y), visual, 2, 2);

    expect(upperLeft.alpha).toBe(255);
    expect(lowerRight.alpha).toBe(255);
    expect(upperLeft.light).toBeGreaterThan(lowerRight.light);
    expect(outside.alpha).toBe(0);

    // Adjacent pixels must display wool-felt fiber micro-variation rather than flat solid fill.
    const neighbor = samplePlushFeltField((x, y) => evaluatePresetPlushSdf("orbit", x, y), visual, 24.4, 24.3);
    expect(Math.abs(upperLeft.light - neighbor.light)).toBeGreaterThan(0);
  });

  it("creates a stable symmetric pixel identity from the conversation ID", () => {
    const first = createSubagentIdenticon("conversation-a");
    const repeated = createSubagentIdenticon("conversation-a");
    const different = createSubagentIdenticon("conversation-b");

    expect(repeated).toEqual(first);
    expect(different).not.toEqual(first);
    expect(first.cells.length).toBeGreaterThan(0);
    for (const cell of first.cells) {
      expect(first.cells).toContainEqual({ x: 4 - cell.x, y: cell.y });
    }
  });

  it("renders a generated avatar only when no configured icon is available", () => {
    const generated = renderToStaticMarkup(
      <SubagentAvatar icon={null} seed="conversation-a" size="compact" />,
    );
    const configured = renderToStaticMarkup(
      <SubagentAvatar icon="bug" seed="conversation-a" size="compact" />,
    );

    expect(generated).toContain("data-subagent-avatar=\"generated\"");
    expect(generated).toContain("shape-rendering=\"crispEdges\"");
    expect(configured).toContain("data-tone=\"rose\"");
    expect(configured).not.toContain("data-subagent-avatar=\"generated\"");
  });
});
