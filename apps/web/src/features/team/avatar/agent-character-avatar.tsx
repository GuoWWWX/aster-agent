import { useId, type ReactElement } from "react";
import type { AgentAvatarPreset } from "@agent/protocol";
import {
  AGENT_AVATAR_PRESET_OPTIONS,
  FLUFFY_PRESET_VISUALS,
  renderPresetBackFallback,
  renderPresetNoseDetail,
  TOOLBAR_FRAMES,
  type FluffyPresetVisual,
} from "./agent-character-presets.js";
import { getBakedPlushAvatarUrl } from "./plush-fur-baker.js";

export { AGENT_AVATAR_PRESET_OPTIONS };

export type CharacterPhase =
  | "idle"
  | "thinking"
  | "coordinating"
  | "working"
  | "monitoring"
  | "scheduled"
  | "proactive"
  | "paused"
  | "failed";

function FluffyCharacterEyes({
  phase,
  uid,
  visual,
}: {
  phase: CharacterPhase;
  uid: string;
  visual: FluffyPresetVisual;
}): ReactElement {
  const leftX = 32 - visual.eyeSpread;
  const rightX = 32 + visual.eyeSpread;
  const eyeY = visual.eyeY;
  const isVisor = visual.eyeStyle === "visor";
  const isPanda = visual.eyeStyle === "panda";
  const isPill = visual.eyeStyle === "pill" || isVisor;
  const activeWork = phase === "working" || phase === "coordinating" || phase === "thinking";

  if (phase === "paused") {
    return (
      <g
        className="fluffy-avatar__eyes"
        fill="none"
        stroke={isVisor || isPanda ? "#EDF6FF" : visual.ink}
        strokeLinecap="round"
        strokeWidth="2.3"
      >
        <path d={`M ${leftX - 3.3} ${eyeY + 0.4} q 3.3 3 6.6 0`} />
        <path d={`M ${rightX - 3.3} ${eyeY + 0.4} q 3.3 3 6.6 0`} />
      </g>
    );
  }

  if (phase === "proactive") {
    return (
      <g
        className="fluffy-avatar__eyes"
        fill="none"
        stroke={isVisor ? "#8DF5FF" : isPanda ? "#FFF6E5" : visual.ink}
        strokeLinecap="round"
        strokeWidth="2.5"
      >
        <path d={`M ${leftX - 3.4} ${eyeY + 1.2} q 3.4 -4.8 6.8 0`} />
        <path d={`M ${rightX - 3.4} ${eyeY + 1.2} q 3.4 -4.8 6.8 0`} />
      </g>
    );
  }

  const rx = isPill ? 3.1 : 3.7;
  const ry = isPill ? 4.8 : 4.2;

  return (
    <g className="fluffy-avatar__eyes">
      {[leftX, rightX].map((cx, idx) => (
        <g key={idx}>
          {isVisor ? (
            <ellipse
              cx={cx}
              cy={eyeY}
              rx={activeWork ? 5.2 : 4.4}
              ry={activeWork ? 6.6 : 5.8}
              fill="#38BDF8"
              opacity={activeWork ? 0.52 : 0.32}
            />
          ) : (
            <ellipse
              cx={cx}
              cy={eyeY + 0.45}
              rx={rx + 0.85}
              ry={ry + 0.8}
              fill={isPanda ? "#FFFDF8" : "#0B0F17"}
              opacity={isPanda ? 0.92 : 0.16}
            />
          )}

          <g className="fluffy-avatar__eye-blink">
            <g className="fluffy-avatar__pupil-track">
              <ellipse
                cx={cx}
                cy={eyeY}
                rx={rx}
                ry={ry}
                fill={isVisor ? `url(#visor-eye-${uid})` : `url(#bead-eye-${uid})`}
              />
              {isPanda ? (
                <ellipse
                  cx={cx}
                  cy={eyeY}
                  rx={rx + 0.55}
                  ry={ry + 0.55}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.88"
                  strokeWidth="0.9"
                />
              ) : null}
              <circle cx={cx - 1.1} cy={eyeY - 1.5} r={isPill ? "1.15" : "1.25"} fill="#FFFFFF" opacity="0.95" />
              <circle cx={cx + 0.95} cy={eyeY + 1.35} r="0.6" fill="#FFFFFF" opacity="0.6" />
            </g>
          </g>
        </g>
      ))}
      {phase === "failed" ? (
        <g fill="none" stroke={isVisor ? "#FDA4AF" : visual.ink} strokeLinecap="round" strokeWidth="1.7">
          <path d={`M ${leftX - 3} ${eyeY - 6.6} l 5.8 1.5`} />
          <path d={`M ${rightX + 3} ${eyeY - 6.6} l -5.8 1.5`} />
        </g>
      ) : null}
    </g>
  );
}

/** 3D wool-felt designer-toy character avatar with baked tactile micro-fur and live tracking bead eyes. */
export function AgentCharacterAvatar({
  preset,
  toolbar = false,
  phase = "idle",
}: {
  preset: AgentAvatarPreset;
  toolbar?: boolean;
  phase?: CharacterPhase;
}): ReactElement {
  const uid = useId().replace(/:/gu, "");
  const visual = FLUFFY_PRESET_VISUALS[preset];
  const bakedUrl = getBakedPlushAvatarUrl(preset, visual, toolbar);

  return (
    <svg
      aria-hidden="true"
      className="fluffy-avatar-svg"
      focusable="false"
      viewBox={toolbar ? TOOLBAR_FRAMES[preset] : "0 0 64 64"}
    >
      <defs>
        <radialGradient id={`fur-${uid}`} cx="34%" cy="26%" r="74%">
          <stop offset="0%" stopColor={visual.furHighlight} />
          <stop offset="46%" stopColor={visual.furMid} />
          <stop offset="100%" stopColor={visual.furShadow} />
        </radialGradient>
        <linearGradient id={`bead-eye-${uid}`} x1="25%" x2="80%" y1="10%" y2="95%">
          <stop offset="0%" stopColor="#2F3748" />
          <stop offset="45%" stopColor="#12161F" />
          <stop offset="100%" stopColor="#05070B" />
        </linearGradient>
        <linearGradient id={`visor-eye-${uid}`} x1="20%" x2="80%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="#D7FBFF" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
      </defs>

      <g className="fluffy-avatar__body">
        {bakedUrl !== null ? (
          <image
            height="64"
            href={bakedUrl}
            preserveAspectRatio="xMidYMid meet"
            width="64"
            x="0"
            y="0"
          />
        ) : (
          <g>
            {toolbar ? null : (
              <ellipse cx="32" cy="57.8" rx="17" ry="3.1" fill="#0F172A" opacity="0.16" />
            )}
            {renderPresetBackFallback(preset)}
            <path d={visual.bodyPath} fill={`url(#fur-${uid})`} />
          </g>
        )}

        {renderPresetNoseDetail(preset, visual)}
        <FluffyCharacterEyes phase={phase} uid={uid} visual={visual} />
      </g>
    </svg>
  );
}
