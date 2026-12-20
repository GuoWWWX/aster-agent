import type { AgentAvatar } from "@agent/protocol";
import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { useFluffyEyeTracking } from "../../features/team/avatar/fluffy-avatar-rig.js";
import { cn } from "@agent/ui";
import "./agent-presence-companion.css";
import { AgentPresenceFigure } from "./agent-presence-figure.js";
import {
  resolveOrbitDotCount,
  resolvePresencePalette,
  type AgentPresenceState,
} from "./agent-presence-model.js";

const DEFAULT_PRESENCE: AgentPresenceState = { phase: "idle" };

/**
 * Reusable frameless 3D Agent living companion displaying real-time activity,
 * multi-task orbiting DOTS, background monitoring, and proactive outreach cues.
 */
export function AgentPresenceCompanion({
  active = true,
  avatar,
  className,
  interactive = true,
  presence = DEFAULT_PRESENCE,
  showProactiveBadge = true,
  size = "large",
}: {
  active?: boolean;
  avatar: AgentAvatar;
  className?: string;
  interactive?: boolean;
  presence?: AgentPresenceState;
  showProactiveBadge?: boolean;
  size?: "large" | "regular";
}): ReactElement {
  const rootRef = useRef<HTMLSpanElement>(null);
  const phase = presence.phase;
  const palette = resolvePresencePalette(avatar, phase);
  const orbitDotCount = resolveOrbitDotCount(presence);
  const animated = active && phase !== "paused";
  const showRipples = phase === "coordinating" || phase === "thinking" || phase === "working";
  const showRadar = phase === "monitoring" || phase === "scheduled";
  const showProactiveDot = showProactiveBadge && ((presence.proactiveCount ?? 0) > 0 || phase === "proactive");
  const showMonitoringBeacon = Boolean(presence.monitoring) || showRadar;
  useFluffyEyeTracking(rootRef, interactive && active && phase !== "paused");

  const handlePointerMove = (event: ReactPointerEvent<HTMLSpanElement>): void => {
    if (!interactive || !active) return;
    const node = rootRef.current;
    if (node === null) return;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
    node.style.setProperty("--presence-tilt-x", `${(-ny * 10).toFixed(2)}deg`);
    node.style.setProperty("--presence-tilt-y", `${(nx * 12).toFixed(2)}deg`);
    node.style.setProperty("--presence-look-x", `${(nx * 2.1).toFixed(2)}px`);
    node.style.setProperty("--presence-look-y", `${(ny * 1.5).toFixed(2)}px`);
  };

  const handlePointerLeave = (): void => {
    const node = rootRef.current;
    if (node === null) return;
    node.style.removeProperty("--presence-tilt-x");
    node.style.removeProperty("--presence-tilt-y");
    node.style.removeProperty("--presence-look-x");
    node.style.removeProperty("--presence-look-y");
  };

  const style = {
    "--presence-halo": palette.haloColor,
    "--presence-orbit": palette.orbitColor,
    "--presence-rim": palette.rimGlow,
  } as CSSProperties;

  return (
    <span
      ref={rootRef}
      aria-hidden="true"
      className={cn("agent-presence", className)}
      data-agent-presence=""
      data-avatar-kind={avatar.kind}
      data-presence-animated={animated ? "true" : "false"}
      data-presence-phase={phase}
      data-size={size}
      style={style}
      onPointerLeave={interactive ? handlePointerLeave : undefined}
      onPointerMove={interactive ? handlePointerMove : undefined}
    >
      <span className="agent-presence__halo" />

      {showRipples ? (
        <span className="agent-presence__ripples">
          <span className="agent-presence__ripple agent-presence__ripple--1" />
          <span className="agent-presence__ripple agent-presence__ripple--2" />
        </span>
      ) : null}

      {showRadar ? <span className="agent-presence__radar" /> : null}

      {orbitDotCount > 0 ? (
        <span className="agent-presence__orbit" data-orbit-count={orbitDotCount}>
          {Array.from({ length: orbitDotCount }, (_, index) => {
            const angle = Math.round((360 / orbitDotCount) * index);
            return (
              <span
                className="agent-presence__orbit-arm"
                key={index}
                style={{ "--orbit-angle": `${angle}deg` } as CSSProperties}
              >
                <span className="agent-presence__orbit-dot" data-orbit-dot={index} />
              </span>
            );
          })}
        </span>
      ) : null}

      <span className="agent-presence__stage">
        <span className="agent-presence__figure">
          <AgentPresenceFigure avatar={avatar} palette={palette} phase={phase} />
        </span>
      </span>

      <span className="agent-presence__shadow" />

      {showProactiveDot ? (
        <span className="agent-presence__spark" data-presence-cue="proactive" />
      ) : showMonitoringBeacon ? (
        <span className="agent-presence__beacon" data-presence-cue="monitoring" />
      ) : null}
    </span>
  );
}
