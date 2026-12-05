// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentAvatar } from "@agent/protocol";
import { AgentPresenceCompanion } from "./agent-presence-companion.js";
import type { AgentPresenceState } from "./agent-presence-model.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function renderCompanion(props: {
  active?: boolean;
  avatar?: AgentAvatar;
  presence?: AgentPresenceState;
  size?: "large" | "regular";
}): HTMLDivElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <AgentPresenceCompanion
        active={props.active ?? true}
        avatar={props.avatar ?? { icon: "compass", kind: "icon" }}
        presence={props.presence ?? { phase: "idle" }}
        size={props.size ?? "large"}
      />,
    );
  });
  return container;
}

describe("AgentPresenceCompanion", () => {
  it("renders sculpted mascot, role icon class, and scales orbiting DOTS with active tasks", () => {
    const container = renderCompanion({
      avatar: { icon: "compass", kind: "icon" },
      presence: { activeTaskCount: 4, phase: "working" },
    });
    const stage = container.querySelector<HTMLElement>("[data-agent-presence]")!;
    expect(stage.dataset.presencePhase).toBe("working");
    expect(stage.dataset.size).toBe("large");
    expect(stage.dataset.presenceAnimated).toBe("true");
    expect(container.querySelector(".lucide-compass")).not.toBeNull();
    expect(container.querySelectorAll("[data-orbit-dot]")).toHaveLength(4);
  });

  it("renders monitoring radar, proactive cue, paused stillness, and inactive gating", () => {
    const container = renderCompanion({
      presence: { monitoring: true, phase: "monitoring" },
    });
    expect(container.querySelector(".agent-presence__radar")).not.toBeNull();
    expect(container.querySelector('[data-presence-cue="monitoring"]')).not.toBeNull();

    act(() => {
      root?.render(
        <AgentPresenceCompanion
          avatar={{ icon: "bot", kind: "icon" }}
          presence={{ phase: "proactive", proactiveCount: 2 }}
        />,
      );
    });
    expect(container.querySelector('[data-presence-cue="proactive"]')).not.toBeNull();

    act(() => {
      root?.render(
        <AgentPresenceCompanion
          active={false}
          avatar={{ kind: "preset", preset: "fox" }}
          presence={{ phase: "coordinating" }}
        />,
      );
    });
    const stage = container.querySelector<HTMLElement>("[data-agent-presence]")!;
    expect(stage.dataset.presenceAnimated).toBe("false");
    expect(container.querySelector(".agent-presence__orb-frame")).not.toBeNull();

    act(() => {
      root?.render(
        <AgentPresenceCompanion
          avatar={{ dataUrl: "data:image/png;base64,AAAA", fileName: "a.png", kind: "image" }}
          presence={{ phase: "paused" }}
          size="regular"
        />,
      );
    });
    expect(stage.dataset.presencePhase).toBe("paused");
    expect(stage.dataset.presenceAnimated).toBe("false");
    expect(stage.dataset.size).toBe("regular");
    expect(container.querySelector("img")).not.toBeNull();
  });
});
