import { createElement, useId, type ReactElement } from "react";
import type { AgentAvatar } from "@agent/protocol";
import { AgentCharacterAvatar } from "../../features/team/agent-character-avatar.js";
import { resolveAgentAvatarIcon } from "../../features/team/agent-avatar.js";
import type { AgentPresencePalette, AgentPresencePhase } from "./agent-presence-model.js";

function PresenceEyes({
  eyeCore,
  eyeGlow,
  phase,
}: {
  eyeCore: string;
  eyeGlow: string;
  phase: AgentPresencePhase;
}): ReactElement {
  if (phase === "paused") {
    return (
      <g className="agent-presence__eyes" fill="none" stroke={eyeCore} strokeLinecap="round" strokeWidth="2.6">
        <path d="M27.5 39.5q3.5 3.4 7 0" />
        <path d="M45.5 39.5q3.5 3.4 7 0" />
      </g>
    );
  }
  if (phase === "proactive") {
    return (
      <g className="agent-presence__eyes" fill="none" strokeLinecap="round">
        <path d="M27 40.5q4 -5.8 8 0" stroke={eyeCore} strokeWidth="2.8" />
        <path d="M45 40.5q4 -5.8 8 0" stroke={eyeCore} strokeWidth="2.8" />
        <path d="M36.5 46.2q3.5 2.8 7 0" stroke={eyeGlow} strokeWidth="1.9" />
      </g>
    );
  }
  if (phase === "failed") {
    return (
      <g className="agent-presence__eyes">
        <circle cx="31" cy="39" r="4.6" fill={eyeGlow} opacity="0.38" />
        <circle cx="49" cy="39" r="4.6" fill={eyeGlow} opacity="0.38" />
        <circle cx="31" cy="39" r="3.4" fill={eyeCore} />
        <circle cx="49" cy="39" r="3.4" fill={eyeCore} />
        <path d="M36 47.5q4 -2.2 8 0" fill="none" stroke={eyeCore} strokeLinecap="round" strokeWidth="1.8" />
      </g>
    );
  }
  const activeWork = phase === "working" || phase === "coordinating" || phase === "thinking";
  return (
    <g className="agent-presence__eyes">
      <ellipse cx="31" cy="38.5" rx={activeWork ? 5.6 : 4.6} ry={activeWork ? 6.6 : 5.8} fill={eyeGlow} opacity={activeWork ? 0.55 : 0.3} />
      <ellipse cx="49" cy="38.5" rx={activeWork ? 5.6 : 4.6} ry={activeWork ? 6.6 : 5.8} fill={eyeGlow} opacity={activeWork ? 0.55 : 0.3} />
      <rect x="27.4" y="33.4" width="7.2" height="10.2" rx="3.6" fill={eyeCore} className="agent-presence__eye-pill" />
      <rect x="45.4" y="33.4" width="7.2" height="10.2" rx="3.6" fill={eyeCore} className="agent-presence__eye-pill" />
      <circle cx="29.8" cy="36.1" r="1.35" fill="#ffffff" />
      <circle cx="47.8" cy="36.1" r="1.35" fill="#ffffff" />
      {activeWork ? (
        <path d="M36.5 46.8q3.5 2.4 7 0" fill="none" stroke={eyeCore} strokeLinecap="round" strokeOpacity="0.9" strokeWidth="1.7" />
      ) : null}
    </g>
  );
}

/** Sculpted 3D mascot / glass-orb avatar core that renders crisp at interactive header sizes. */
export function AgentPresenceFigure({
  avatar,
  palette,
  phase,
}: {
  avatar: AgentAvatar;
  palette: AgentPresencePalette;
  phase: AgentPresencePhase;
}): ReactElement {
  const uid = useId().replace(/:/gu, "");
  const roleIcon = avatar.kind === "icon" ? resolveAgentAvatarIcon(avatar.icon) : null;

  if (avatar.kind !== "icon") {
    return (
      <span
        className="agent-presence__orb-frame"
        style={{
          borderColor: palette.rimGlow,
          boxShadow: `inset 0 2px 5px rgba(255, 255, 255, 0.55), inset 0 -4px 8px ${palette.haloColor}, 0 8px 16px rgba(15, 23, 42, 0.16)`,
        }}
      >
        <span className="agent-presence__orb-media">
          {avatar.kind === "image" ? (
            <img alt="" src={avatar.dataUrl} />
          ) : (
            <AgentCharacterAvatar preset={avatar.preset} />
          )}
        </span>
        <svg aria-hidden="true" className="agent-presence__orb-gloss" focusable="false" viewBox="0 0 64 64">
          <defs>
            <linearGradient id={`orb-glaze-${uid}`} x1="12%" x2="88%" y1="6%" y2="85%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.52" />
              <stop offset="42%" stopColor="#ffffff" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M8 22C10 10 22 6 36 6c11 0 18 5 20 13-13-6-29-4-48 3Z" fill={`url(#orb-glaze-${uid})`} />
        </svg>
      </span>
    );
  }

  const shellGradId = `presence-shell-${uid}`;
  const podShadeId = `presence-pod-${uid}`;
  const visorGradId = `presence-visor-${uid}`;
  const glossGradId = `presence-gloss-${uid}`;
  const antennaGradId = `presence-antenna-${uid}`;

  return (
    <span className="agent-presence__mascot">
      <svg aria-hidden="true" className="agent-presence__mascot-svg" focusable="false" viewBox="0 0 80 80">
        <defs>
          <radialGradient id={shellGradId} cx="32%" cy="24%" r="76%">
            <stop offset="0%" stopColor={palette.shellHighlight} />
            <stop offset="32%" stopColor={palette.shellLight} />
            <stop offset="72%" stopColor={palette.shellMid} />
            <stop offset="100%" stopColor={palette.shellDark} />
          </radialGradient>
          <linearGradient id={podShadeId} x1="0%" x2="100%" y1="0%" y2="100%">
            <stop offset="0%" stopColor={palette.shellLight} />
            <stop offset="100%" stopColor={palette.shellDark} />
          </linearGradient>
          <linearGradient id={visorGradId} x1="20%" x2="80%" y1="0%" y2="100%">
            <stop offset="0%" stopColor={palette.visorTop} />
            <stop offset="100%" stopColor={palette.visorBottom} />
          </linearGradient>
          <linearGradient id={glossGradId} x1="15%" x2="85%" y1="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
            <stop offset="55%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={antennaGradId} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="55%" stopColor={palette.antennaColor} />
            <stop offset="100%" stopColor={palette.shellMid} />
          </radialGradient>
        </defs>

        <g className="agent-presence__antenna">
          <path d="M40 16V9" stroke={palette.shellDark} strokeLinecap="round" strokeWidth="3.2" />
          <circle cx="40" cy="7.5" r="7.5" fill={palette.eyeGlow} opacity="0.36" className="agent-presence__antenna-glow" />
          <circle cx="40" cy="7.5" r="4.6" fill={`url(#${antennaGradId})`} />
          <circle cx="38.4" cy="5.9" r="1.2" fill="#ffffff" opacity="0.95" />
        </g>

        <rect x="6.5" y="34" width="8.5" height="17" rx="4.2" fill={`url(#${podShadeId})`} />
        <rect x="65" y="34" width="8.5" height="17" rx="4.2" fill={`url(#${podShadeId})`} />

        <rect
          x="13"
          y="14"
          width="54"
          height="52"
          rx="22"
          fill={`url(#${shellGradId})`}
          stroke={palette.rimGlow}
          strokeOpacity="0.72"
          strokeWidth="1.2"
        />
        <ellipse
          cx="30"
          cy="21"
          rx="13.5"
          ry="4.2"
          transform="rotate(-14 30 21)"
          fill="#ffffff"
          opacity="0.45"
        />

        <rect
          x="19"
          y="24"
          width="42"
          height="30"
          rx="13"
          fill={`url(#${visorGradId})`}
          stroke={palette.rimGlow}
          strokeOpacity="0.48"
          strokeWidth="1.1"
        />
        {(phase === "monitoring" || phase === "scheduled") ? (
          <rect
            className="agent-presence__visor-scan"
            x="21"
            y="28"
            width="38"
            height="4"
            rx="2"
            fill={palette.eyeGlow}
            opacity="0.28"
          />
        ) : null}

        <PresenceEyes eyeCore={palette.eyeCore} eyeGlow={palette.eyeGlow} phase={phase} />

        <path d="M21 31c2-5 8-7 19-7 10 0 15 2 18 6-12-3-25-2-37 1Z" fill={`url(#${glossGradId})`} />
      </svg>

      {roleIcon === null ? null : (
        <span
          className="agent-presence__role-badge"
          style={{
            background: palette.badgeBg,
            borderColor: palette.badgeBorder,
            color: palette.badgeFg,
          }}
        >
          {createElement(roleIcon, { "aria-hidden": true, size: 11, strokeWidth: 2.2 })}
        </span>
      )}
    </span>
  );
}
