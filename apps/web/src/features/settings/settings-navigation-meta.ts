import {
  Archive,
  Boxes,
  Brain,
  Globe2,
  Info,
  KeyRound,
  Layers,
  MonitorCog,
  Palette,
  Phone,
  PlugZap,
  Puzzle,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  UsersRound,
  Volume2,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";

import { createElement, type ReactElement } from "react";
import type { SettingsSection } from "../../stores/workbench-ui-store.js";

export type SettingsIconTone =
  | "amber"
  | "blue"
  | "cyan"
  | "emerald"
  | "indigo"
  | "rose"
  | "slate"
  | "violet";

export type SettingsNavItem = {
  icon: LucideIcon;
  id: SettingsSection;
  label: string;
  group: string;
  tone: SettingsIconTone;
};

export const SETTINGS_NAVIGATION: readonly SettingsNavItem[] = [
  { id: "general", label: "常规设置", icon: SlidersHorizontal, group: "应用", tone: "blue" },
  { id: "appearance", label: "外观", icon: Palette, group: "应用", tone: "violet" },
  { id: "sounds", label: "提示音", icon: Volume2, group: "应用", tone: "amber" },
  { id: "permissions", label: "权限", icon: ShieldCheck, group: "应用", tone: "emerald" },
  { id: "models", label: "模型配置", icon: Boxes, group: "模型与智能体", tone: "blue" },
  { id: "reasoning", label: "模型目录", icon: Layers, group: "模型与智能体", tone: "indigo" },
  { id: "accounts", label: "账号管理", icon: KeyRound, group: "模型与智能体", tone: "amber" },
  { id: "agents", label: "Agent 与团队", icon: UsersRound, group: "模型与智能体", tone: "violet" },
  { id: "memory", label: "个性化与记忆", icon: Brain, group: "模型与智能体", tone: "rose" },
  { id: "plugins", label: "插件", icon: Puzzle, group: "扩展与集成", tone: "cyan" },
  { id: "skills", label: "Skill", icon: Sparkles, group: "扩展与集成", tone: "amber" },
  { id: "mcp", label: "MCP", icon: PlugZap, group: "扩展与集成", tone: "emerald" },
  { id: "browser", label: "浏览器", icon: Globe2, group: "工作区工具", tone: "blue" },
  { id: "computer-use", label: "电脑控制", icon: MonitorCog, group: "工作区工具", tone: "cyan" },
  { id: "terminal", label: "终端", icon: Terminal, group: "工作区工具", tone: "emerald" },
  { id: "voice", label: "语音通话", icon: Phone, group: "工作区工具", tone: "rose" },
  { id: "archived", label: "已归档对话", icon: Archive, group: "数据与关于", tone: "slate" },
  { id: "about", label: "关于", icon: Info, group: "数据与关于", tone: "blue" },
];

const SETTINGS_SECTION_ICON_NODE_BY_TITLE = new Map<string, ReactElement>(
  SETTINGS_NAVIGATION.map((item) => {
    const iconProps: LucideProps & { "data-icon-tone": SettingsIconTone } = {
      "aria-hidden": true,
      className: "settings-section__title-icon",
      "data-icon-tone": item.tone,
      size: 18,
      strokeWidth: 1.8,
    };
    return [item.label, createElement(item.icon, iconProps)];
  }),
);

export function getSettingsSectionIconNode(title: string): ReactElement | null {
  return SETTINGS_SECTION_ICON_NODE_BY_TITLE.get(title) ?? null;
}
