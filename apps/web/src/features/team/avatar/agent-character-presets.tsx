import type { ReactNode } from "react";
import type { AgentAvatarPreset } from "@agent/protocol";
import { createFluffyBlobPath, createFluffyRoundedBoxPath } from "./fluffy-avatar-rig.js";
import type { PlushPaletteColors } from "./plush-fur-baker.js";

export const AGENT_AVATAR_PRESET_OPTIONS = [
  { id: "orbit", label: "阿圆" }, { id: "pixel", label: "方方" },
  { id: "sprout", label: "芽芽" }, { id: "ember", label: "小橘" },
  { id: "luna", label: "月牙" }, { id: "cloud", label: "云朵" },
  { id: "robot", label: "小机灵" }, { id: "fox", label: "小狐狸" },
  { id: "cat", label: "夜猫" }, { id: "panda", label: "团团" },
  { id: "astro", label: "星航" }, { id: "owl", label: "咕咕" },
] as const satisfies readonly { id: AgentAvatarPreset; label: string }[];

export const TOOLBAR_FRAMES: Record<AgentAvatarPreset, string> = {
  orbit: "6 6 52 52", pixel: "6 6 52 52", sprout: "6 3 52 57",
  ember: "6 6 52 54", luna: "7 6 50 53", cloud: "4 7 56 53",
  robot: "3 0 58 58", fox: "7 4 50 56", cat: "5 4 54 56",
  panda: "3 4 58 57", astro: "2 3 60 61", owl: "6 6 52 55",
};

export type FluffyPresetVisual = PlushPaletteColors & {
  bodyPath: string;
  bodyCenterY: number;
  eyeY: number;
  eyeSpread: number;
  eyeStyle: "bead" | "pill" | "panda" | "visor";
  ink: string;
};

const ROUND_PLUSH_A = createFluffyBlobPath(32, 35.5, 22, 20.5, 24, 2.0, 11);
const ROUND_PLUSH_B = createFluffyBlobPath(32, 36.5, 21.5, 19.8, 22, 1.95, 23);
const CLOUD_PLUSH = createFluffyBlobPath(32, 35, 24.5, 20, 20, 3.1, 37);
const CUBE_PLUSH = createFluffyRoundedBoxPath(32, 35.5, 21.5, 19.5, 10, 24, 1.65, 19);
const BOT_PLUSH = createFluffyRoundedBoxPath(32, 37, 20.5, 18, 9.5, 22, 1.5, 41);

export const FLUFFY_PRESET_VISUALS: Record<AgentAvatarPreset, FluffyPresetVisual> = {
  orbit: {
    bodyPath: ROUND_PLUSH_A, bodyCenterY: 35.5, eyeY: 34, eyeSpread: 8.8, eyeStyle: "pill",
    furHighlight: "#FFE896", furMid: "#F5B025", furShadow: "#B65F07", furRim: "#FFF2BE",
    ink: "#261606",
  },
  pixel: {
    bodyPath: CUBE_PLUSH, bodyCenterY: 35.5, eyeY: 34.5, eyeSpread: 9.2, eyeStyle: "bead",
    furHighlight: "#B5DAFF", furMid: "#2E7CF6", furShadow: "#1446A8", furRim: "#D6ECFF",
    ink: "#0B1B3B",
  },
  sprout: {
    bodyPath: ROUND_PLUSH_B, bodyCenterY: 36.5, eyeY: 35.8, eyeSpread: 8.8, eyeStyle: "pill",
    furHighlight: "#DDF7B5", furMid: "#68BA46", furShadow: "#2E6D22", furRim: "#ECFFD0",
    secondaryHighlight: "#EBFFD0", secondaryMid: "#7ED058", secondaryShadow: "#3B822D",
    ink: "#10280E",
  },
  ember: {
    bodyPath: ROUND_PLUSH_A, bodyCenterY: 34.5, eyeY: 33.8, eyeSpread: 9.0, eyeStyle: "bead",
    furHighlight: "#FFC4B2", furMid: "#E6483E", furShadow: "#961C1A", furRim: "#FFDAD0",
    ink: "#2B0C0C",
  },
  luna: {
    bodyPath: ROUND_PLUSH_A, bodyCenterY: 35.5, eyeY: 34.5, eyeSpread: 9.0, eyeStyle: "pill",
    furHighlight: "#F8B8F0", furMid: "#C94AC9", furShadow: "#731A82", furRim: "#FCD5F8",
    ink: "#26082E",
  },
  cloud: {
    bodyPath: CLOUD_PLUSH, bodyCenterY: 35, eyeY: 35, eyeSpread: 8.8, eyeStyle: "pill",
    furHighlight: "#FFFFFF", furMid: "#E9F1FA", furShadow: "#AEBFD9", furRim: "#FFFFFF",
    ink: "#162438",
  },
  robot: {
    bodyPath: BOT_PLUSH, bodyCenterY: 37, eyeY: 37.2, eyeSpread: 8.6, eyeStyle: "visor",
    furHighlight: "#C4FAF3", furMid: "#2ABCA9", furShadow: "#126D69", furRim: "#DDFDF9",
    secondaryHighlight: "#FFF3B0", secondaryMid: "#5FE7EE", secondaryShadow: "#1995B2",
    ink: "#0A2B2E",
  },
  fox: {
    bodyPath: ROUND_PLUSH_B, bodyCenterY: 36.5, eyeY: 34, eyeSpread: 9.0, eyeStyle: "bead",
    furHighlight: "#FFD0A1", furMid: "#EA6C28", furShadow: "#9E330B", furRim: "#FFE0C0",
    secondaryHighlight: "#FFFDF7", secondaryMid: "#FBEBD4", secondaryShadow: "#D4B596",
    ink: "#2B1307",
  },
  cat: {
    bodyPath: ROUND_PLUSH_B, bodyCenterY: 36.5, eyeY: 35, eyeSpread: 9.2, eyeStyle: "pill",
    furHighlight: "#CED8FF", furMid: "#5E72BE", furShadow: "#2D3B73", furRim: "#E3E9FF",
    secondaryHighlight: "#FFD4E5", secondaryMid: "#EE9DB9", secondaryShadow: "#B85F81",
    ink: "#101730",
  },
  panda: {
    bodyPath: ROUND_PLUSH_B, bodyCenterY: 36.2, eyeY: 34, eyeSpread: 9.6, eyeStyle: "panda",
    furHighlight: "#FFFFFF", furMid: "#F2ECE0", furShadow: "#BFB39F", furRim: "#FFFDF9",
    patchHighlight: "#4B5568", patchMid: "#2C3240", patchShadow: "#12161F",
    ink: "#141821",
  },
  astro: {
    bodyPath: ROUND_PLUSH_A, bodyCenterY: 34.5, eyeY: 34.5, eyeSpread: 8.6, eyeStyle: "bead",
    furHighlight: "#C7D5FF", furMid: "#4E62D6", furShadow: "#242D88", furRim: "#DCE5FF",
    secondaryHighlight: "#DFE6FF", secondaryMid: "#687AE6", secondaryShadow: "#2F3A99",
    ink: "#101540",
  },
  owl: {
    bodyPath: ROUND_PLUSH_B, bodyCenterY: 36, eyeY: 33.8, eyeSpread: 9.2, eyeStyle: "bead",
    furHighlight: "#CEF4EA", furMid: "#479B92", furShadow: "#215B58", furRim: "#E3FAF4",
    secondaryHighlight: "#FFFDF6", secondaryMid: "#F5ECD6", secondaryShadow: "#C4B497",
    ink: "#0F2928",
  },
};

export function renderPresetBackFallback(preset: AgentAvatarPreset): ReactNode {
  switch (preset) {
    case "sprout":
      return <g strokeLinecap="round">
        <path d="M31.5 16.5 22 9.5M32.5 16.5 42.5 10.2" stroke="#5AA93D" strokeWidth="7" />
      </g>;
    case "luna":
      return <g fill="#B33DB3">
        <ellipse cx="15.5" cy="17.5" rx="6" ry="8.5" transform="rotate(-18 15.5 17.5)" />
        <ellipse cx="48.5" cy="17.5" rx="6" ry="8.5" transform="rotate(18 48.5 17.5)" />
      </g>;
    case "robot":
      return <g fill="#26A998">
        <path d="M32 19V11" stroke="#1E8B7D" strokeLinecap="round" strokeWidth="3.5" />
        <circle cx="32" cy="9.5" r="4.6" fill="#5FE7EE" />
        <rect x="6" y="29" width="7" height="14" rx="3.5" />
        <rect x="51" y="29" width="7" height="14" rx="3.5" />
      </g>;
    case "fox":
    case "cat": {
      const color = preset === "fox" ? "#DC5F1E" : "#5163AD";
      return <g fill={color}>
        <ellipse cx="15" cy="18.5" rx="6.5" ry="9" transform="rotate(-18 15 18.5)" />
        <ellipse cx="49" cy="18.5" rx="6.5" ry="9" transform="rotate(18 49 18.5)" />
      </g>;
    }
    case "panda":
      return <g fill="#2C3240">
        <circle cx="14.8" cy="16.2" r="7.5" /><circle cx="49.2" cy="16.2" r="7.5" />
      </g>;
    default:
      return null;
  }
}

export function renderPresetNoseDetail(preset: AgentAvatarPreset, visual: FluffyPresetVisual): ReactNode {
  if (preset === "fox" || preset === "panda") {
    return <ellipse cx="32" cy={visual.eyeY + 5.6} rx="2.3" ry="1.6" fill={visual.ink} opacity="0.88" />;
  }
  if (preset === "owl") {
    return <path d="m29.5 37.8 2.5 4.2 2.5-4.2c-1.2-.6-3.8-.6-5 0Z" fill="#E89235" />;
  }
  return null;
}
