import { createElement, useId, type ReactElement } from "react";
import type { AgentAvatar, AgentAvatarIcon, AgentAvatarPreset } from "@agent/protocol";
import { AgentCharacterAvatar } from "../../features/team/avatar/agent-character-avatar.js";
import { resolveAgentAvatarIcon } from "../../features/team/avatar/agent-avatar.js";
import type { AgentPresencePalette, AgentPresencePhase } from "./agent-presence-model.js";

function mapIconToPlushPreset(icon: AgentAvatarIcon): AgentAvatarPreset {
  switch (icon) {
    case "sparkles":
    case "atom":
    case "rocket":
      return "orbit";
    case "compass":
    case "telescope":
    case "search":
    case "scan-search":
    case "file-search":
    case "microscope":
      return "owl";
    case "code":
    case "terminal":
    case "binary":
    case "laptop":
    case "settings":
    case "workflow":
    case "gauge":
    case "blocks":
    case "briefcase":
      return "pixel";
    case "hammer":
    case "wrench":
    case "lightbulb":
    case "crown":
    case "key":
    case "box":
    case "cog":
      return "fox";
    case "shield":
    case "check-check":
    case "clipboard-check":
    case "flask":
    case "test-tube":
    case "book":
    case "package-check":
    case "badge-check":
    case "library":
      return "sprout";
    case "palette":
    case "brush":
    case "brain":
    case "gem":
    case "shapes":
    case "pen-tool":
    case "aperture":
    case "languages":
    case "puzzle":
      return "luna";
    case "bug":
    case "zap":
    case "crosshair":
    case "handshake":
    case "git-branch":
      return "ember";
    case "server-cog":
    case "database":
    case "cpu":
    case "radar":
    case "network":
    case "route":
      return "robot";
    default:
      return "cloud";
  }
}

/** Sculpted 3D wool-felt character companion crisp at conversation and group-chat header sizes. */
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
  const plushPreset = avatar.kind === "preset"
    ? avatar.preset
    : avatar.kind === "icon"
      ? mapIconToPlushPreset(avatar.icon)
      : null;

  return (
    <span
      className="agent-presence__orb-frame"
      data-frameless-plush={plushPreset !== null ? "true" : undefined}
      style={avatar.kind === "image" ? {
        borderColor: palette.rimGlow,
        boxShadow: `inset 0 2px 5px rgba(255, 255, 255, 0.55), inset 0 -4px 8px ${palette.haloColor}, 0 8px 16px rgba(15, 23, 42, 0.16)`,
      } : undefined}
    >
      <span className="agent-presence__orb-media">
        {avatar.kind === "image" ? (
          <img alt="" src={avatar.dataUrl} />
        ) : plushPreset !== null ? (
          <AgentCharacterAvatar phase={phase} preset={plushPreset} />
        ) : null}
      </span>

      {avatar.kind === "image" ? (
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
      ) : null}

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
