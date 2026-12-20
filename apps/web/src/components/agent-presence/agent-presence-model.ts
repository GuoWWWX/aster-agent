import type { AgentAvatar, AgentAvatarPreset, TeamChatActivity } from "@agent/protocol";

export type AgentPresencePhase =
  | "idle"
  | "thinking"
  | "coordinating"
  | "working"
  | "monitoring"
  | "scheduled"
  | "proactive"
  | "paused"
  | "failed";

export type AgentPresenceState = {
  phase: AgentPresencePhase;
  activeTaskCount?: number;
  scheduledTaskCount?: number;
  monitoring?: boolean;
  proactiveCount?: number;
  actionLabel?: string;
};

export type AgentPresencePalette = {
  antennaColor: string;
  badgeBg: string;
  badgeBorder: string;
  badgeFg: string;
  eyeCore: string;
  eyeGlow: string;
  haloColor: string;
  orbitColor: string;
  rimGlow: string;
  shellDark: string;
  shellHighlight: string;
  shellLight: string;
  shellMid: string;
  visorBottom: string;
  visorTop: string;
};

type ToneKey = "amber" | "blue" | "cyan" | "emerald" | "rose" | "violet";

const ICON_TONE_GROUPS: Record<ToneKey, readonly string[]> = {
  amber: ["hammer", "wrench", "lightbulb", "box", "cog", "crown", "key", "server-cog"],
  blue: ["bot", "code", "terminal", "binary", "briefcase", "user", "gauge", "laptop", "route", "settings", "workflow"],
  cyan: ["compass", "database", "search", "atom", "chart", "cloud", "file-search", "globe", "link", "network", "radar", "scan-search"],
  emerald: ["shield", "flask", "book", "activity", "badge-check", "check-check", "clipboard-check", "fingerprint", "library", "package-check", "test-tube"],
  rose: ["bug", "palette", "zap", "brush", "crosshair", "git-branch", "handshake", "pen-tool", "shapes"],
  violet: ["sparkles", "brain", "rocket", "aperture", "blocks", "cpu", "gem", "languages", "microscope", "puzzle", "telescope"],
};

const PRESET_TONE: Record<AgentAvatarPreset, ToneKey> = {
  astro: "blue",
  cat: "violet",
  cloud: "cyan",
  ember: "rose",
  fox: "amber",
  luna: "violet",
  orbit: "amber",
  owl: "emerald",
  panda: "blue",
  pixel: "blue",
  robot: "cyan",
  sprout: "emerald",
};

const BASE_PALETTES: Record<ToneKey, Omit<AgentPresencePalette, "antennaColor" | "eyeCore" | "eyeGlow" | "haloColor" | "orbitColor">> = {
  blue: {
    badgeBg: "rgba(239, 246, 255, 0.94)",
    badgeBorder: "rgba(147, 197, 253, 0.9)",
    badgeFg: "#1d4ed8",
    rimGlow: "#93c5fd",
    shellDark: "#1d4ed8",
    shellHighlight: "#f0f9ff",
    shellLight: "#bfdbfe",
    shellMid: "#3b82f6",
    visorBottom: "#0f172a",
    visorTop: "#1e293b",
  },
  cyan: {
    badgeBg: "rgba(236, 254, 255, 0.94)",
    badgeBorder: "rgba(103, 232, 249, 0.9)",
    badgeFg: "#0e7490",
    rimGlow: "#67e8f9",
    shellDark: "#0e7490",
    shellHighlight: "#ecfeff",
    shellLight: "#a5f3fc",
    shellMid: "#06b6d4",
    visorBottom: "#082f49",
    visorTop: "#164e63",
  },
  emerald: {
    badgeBg: "rgba(236, 253, 245, 0.94)",
    badgeBorder: "rgba(110, 231, 183, 0.9)",
    badgeFg: "#047857",
    rimGlow: "#6ee7b7",
    shellDark: "#047857",
    shellHighlight: "#ecfdf5",
    shellLight: "#a7f3d0",
    shellMid: "#10b981",
    visorBottom: "#052e16",
    visorTop: "#064e3b",
  },
  amber: {
    badgeBg: "rgba(255, 251, 235, 0.94)",
    badgeBorder: "rgba(252, 211, 77, 0.9)",
    badgeFg: "#b45309",
    rimGlow: "#fcd34d",
    shellDark: "#b45309",
    shellHighlight: "#fffbeb",
    shellLight: "#fde68a",
    shellMid: "#f59e0b",
    visorBottom: "#27170b",
    visorTop: "#422006",
  },
  rose: {
    badgeBg: "rgba(255, 241, 242, 0.94)",
    badgeBorder: "rgba(253, 164, 175, 0.9)",
    badgeFg: "#be123c",
    rimGlow: "#fda4af",
    shellDark: "#be123c",
    shellHighlight: "#fff1f2",
    shellLight: "#fecdd3",
    shellMid: "#f43f5e",
    visorBottom: "#2b0d17",
    visorTop: "#4c0519",
  },
  violet: {
    badgeBg: "rgba(245, 243, 255, 0.94)",
    badgeBorder: "rgba(196, 181, 253, 0.9)",
    badgeFg: "#6d28d9",
    rimGlow: "#c4b5fd",
    shellDark: "#5b21b6",
    shellHighlight: "#f5f3ff",
    shellLight: "#ddd6fe",
    shellMid: "#8b5cf6",
    visorBottom: "#17112b",
    visorTop: "#2e1065",
  },
};

const PHASE_ACCENTS: Record<AgentPresencePhase, Pick<AgentPresencePalette, "antennaColor" | "eyeCore" | "eyeGlow" | "haloColor" | "orbitColor">> = {
  idle: {
    antennaColor: "#bae6fd",
    eyeCore: "#e0f2fe",
    eyeGlow: "rgba(125, 211, 252, 0.55)",
    haloColor: "rgba(96, 165, 250, 0.22)",
    orbitColor: "#7dd3fc",
  },
  thinking: {
    antennaColor: "#c4b5fd",
    eyeCore: "#ede9fe",
    eyeGlow: "rgba(167, 139, 250, 0.85)",
    haloColor: "rgba(139, 92, 246, 0.34)",
    orbitColor: "#a78bfa",
  },
  coordinating: {
    antennaColor: "#a5b4fc",
    eyeCore: "#e0e7ff",
    eyeGlow: "rgba(129, 140, 248, 0.9)",
    haloColor: "rgba(99, 102, 241, 0.36)",
    orbitColor: "#818cf8",
  },
  working: {
    antennaColor: "#67e8f9",
    eyeCore: "#ecfeff",
    eyeGlow: "rgba(56, 189, 248, 0.92)",
    haloColor: "rgba(14, 165, 233, 0.36)",
    orbitColor: "#38bdf8",
  },
  monitoring: {
    antennaColor: "#5eead4",
    eyeCore: "#ccfbf1",
    eyeGlow: "rgba(45, 212, 191, 0.82)",
    haloColor: "rgba(20, 184, 166, 0.3)",
    orbitColor: "#2dd4bf",
  },
  scheduled: {
    antennaColor: "#6ee7b7",
    eyeCore: "#d1fae5",
    eyeGlow: "rgba(52, 211, 153, 0.84)",
    haloColor: "rgba(16, 185, 129, 0.3)",
    orbitColor: "#34d399",
  },
  proactive: {
    antennaColor: "#fde68a",
    eyeCore: "#fef3c7",
    eyeGlow: "rgba(251, 191, 36, 0.9)",
    haloColor: "rgba(245, 158, 11, 0.36)",
    orbitColor: "#fbbf24",
  },
  paused: {
    antennaColor: "#cbd5e1",
    eyeCore: "#cbd5e1",
    eyeGlow: "rgba(148, 163, 184, 0.35)",
    haloColor: "rgba(148, 163, 184, 0.16)",
    orbitColor: "#94a3b8",
  },
  failed: {
    antennaColor: "#fda4af",
    eyeCore: "#ffe4e6",
    eyeGlow: "rgba(244, 63, 94, 0.88)",
    haloColor: "rgba(244, 63, 94, 0.34)",
    orbitColor: "#fb7185",
  },
};

function resolveTone(avatar: AgentAvatar): ToneKey {
  if (avatar.kind === "preset") return PRESET_TONE[avatar.preset];
  if (avatar.kind === "icon") {
    for (const [tone, ids] of Object.entries(ICON_TONE_GROUPS) as Array<[ToneKey, readonly string[]]>) {
      if (ids.includes(avatar.icon)) return tone;
    }
  }
  return "blue";
}

export function resolvePresencePalette(
  avatar: AgentAvatar,
  phase: AgentPresencePhase,
): AgentPresencePalette {
  const base = BASE_PALETTES[resolveTone(avatar)];
  const accent = PHASE_ACCENTS[phase];
  return { ...base, ...accent };
}

export function resolveOrbitDotCount(state: AgentPresenceState): number {
  switch (state.phase) {
    case "idle":
    case "paused":
    case "failed":
      return 0;
    case "thinking":
    case "coordinating":
      return 3;
    case "working":
      return Math.min(5, Math.max(2, state.activeTaskCount ?? 2));
    case "monitoring":
    case "scheduled":
    case "proactive":
      return 2;
  }
}

export function mapTeamChatActivityToPresence(
  activity: TeamChatActivity | null,
  options?: { pausing?: boolean },
): AgentPresenceState {
  if (options?.pausing) {
    return { actionLabel: "正在暂停…", phase: "paused" };
  }
  switch (activity?.status) {
    case "coordinating":
      return {
        actionLabel: "正在协调群聊",
        activeTaskCount: Math.max(1, activity.pendingDeliveryCount),
        phase: "coordinating",
      };
    case "working":
      return {
        actionLabel: activity.activeMemberCount > 0
          ? `${activity.activeMemberCount} 位成员正在处理`
          : "等待成员开始处理",
        activeTaskCount: Math.max(1, activity.activeMemberCount || activity.pendingDeliveryCount),
        phase: "working",
      };
    case "paused":
      return { actionLabel: "已暂停", phase: "paused" };
    case "failed":
      return { actionLabel: "协调失败，点击查看", phase: "failed" };
    default:
      return { actionLabel: "空闲", phase: "idle" };
  }
}
