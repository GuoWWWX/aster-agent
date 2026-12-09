import type { PluginMarketplaceCategory, PluginSource } from "@agent/protocol";
import gitbook from "@iconify-icons/simple-icons/gitbook";
import github from "@iconify-icons/simple-icons/github";
import googlechrome from "@iconify-icons/simple-icons/googlechrome";
import linear from "@iconify-icons/simple-icons/linear";
import modelcontextprotocol from "@iconify-icons/simple-icons/modelcontextprotocol";
import fileTypeExcel from "@iconify-icons/vscode-icons/file-type-excel";
import fileTypeGit from "@iconify-icons/vscode-icons/file-type-git";
import fileTypeMarkdown from "@iconify-icons/vscode-icons/file-type-markdown";
import fileTypePowerpoint from "@iconify-icons/vscode-icons/file-type-powerpoint";
import fileTypeTypescriptOfficial from "@iconify-icons/vscode-icons/file-type-typescript-official";
import fileTypeWord from "@iconify-icons/vscode-icons/file-type-word";
import { Icon } from "@iconify/react";
import { Activity, Monitor, Palette, PanelsTopLeft, Puzzle, Sparkles, Terminal } from "lucide-react";
import type { ReactElement } from "react";

const OFFICE_FORMATS = [
  { icon: fileTypeWord, label: "Word .docx" },
  { icon: fileTypeExcel, label: "Excel .xlsx" },
  { icon: fileTypePowerpoint, label: "PPT .pptx" },
] as const;

export function OfficeFormatBadges(): ReactElement {
  return (
    <div aria-label="支持 Office 文档格式" className="flex flex-wrap items-center gap-1.5">
      {OFFICE_FORMATS.map(({ icon, label }) => (
        <span key={label} className="plugin-format-pill">
          <Icon aria-hidden="true" height={15} icon={icon} width={15} />
          <span>{label}</span>
        </span>
      ))}
    </div>
  );
}

export function PluginBrandIcon({
  category,
  mcpCount = 0,
  pluginId,
  size = "lg",
  skillCount = 0,
  sourceKind,
  themeAccent,
  themeCanvas,
}: {
  category?: PluginMarketplaceCategory | undefined;
  mcpCount?: number | undefined;
  pluginId: string;
  size?: "sm" | "md" | "lg" | undefined;
  skillCount?: number | undefined;
  sourceKind?: PluginSource["kind"] | undefined;
  themeAccent?: string | undefined;
  themeCanvas?: string | undefined;
}): ReactElement {
  const sizeModifier = size === "sm" ? " plugin-logo-squircle--sm" : size === "md" ? " plugin-logo-squircle--md" : "";
  const squircleClass = `plugin-logo-squircle${sizeModifier}`;
  const iconSize = size === "sm" ? 18 : size === "md" ? 20 : 22;
  if (pluginId === "builtin.office") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background:
            "linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(22,163,74,0.10) 50%, rgba(234,88,12,0.12) 100%)",
          borderColor: "rgba(59,130,246,0.28)",
        }}
      >
        <span className={`relative flex items-center justify-center ${size === "sm" ? "h-5 w-7" : "h-6 w-9"}`}>
          <span className="absolute left-0.5 top-0.5 -rotate-6 drop-shadow-xs">
            <Icon height={size === "sm" ? 13 : 16} icon={fileTypeWord} width={size === "sm" ? 13 : 16} />
          </span>
          <span className="absolute right-0.5 top-0.5 rotate-6 drop-shadow-xs">
            <Icon height={size === "sm" ? 13 : 16} icon={fileTypePowerpoint} width={size === "sm" ? 13 : 16} />
          </span>
          <span className="relative z-10 translate-y-1 drop-shadow-sm">
            <Icon height={size === "sm" ? 14 : 18} icon={fileTypeExcel} width={size === "sm" ? 14 : 18} />
          </span>
        </span>
      </span>
    );
  }

  if (pluginId === "builtin.browser") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(14,165,233,0.16), rgba(37,99,235,0.10))",
          borderColor: "rgba(14,165,233,0.32)",
          color: "#0284c7",
        }}
      >
        <Icon height={iconSize} icon={googlechrome} width={iconSize} />
      </span>
    );
  }

  if (pluginId === "builtin.computer-use") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(99,102,241,0.16), rgba(139,92,246,0.10))",
          borderColor: "rgba(99,102,241,0.32)",
          color: "#6366f1",
        }}
      >
        <Monitor className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  if (pluginId === "builtin.terminal") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.16), rgba(15,23,42,0.12))",
          borderColor: "rgba(16,185,129,0.34)",
          color: "#10b981",
        }}
      >
        <Terminal className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  if (pluginId === "builtin.app-manual") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(245,158,11,0.16), rgba(217,119,6,0.10))",
          borderColor: "rgba(245,158,11,0.34)",
          color: "#d97706",
        }}
      >
        <Icon height={iconSize - 1} icon={gitbook} width={iconSize - 1} />
      </span>
    );
  }

  if (pluginId === "builtin.usage-telemetry") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.16), rgba(13,148,136,0.12))",
          borderColor: "rgba(16,185,129,0.34)",
          color: "#059669",
        }}
      >
        <Activity className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  if (category === "theme" || themeAccent !== undefined) {
    const accent = themeAccent ?? "#38bdf8";
    const canvas = themeCanvas ?? "rgba(56,189,248,0.14)";
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          backgroundColor: canvas,
          borderColor: accent,
          color: accent,
        }}
      >
        <Palette className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  if (pluginId === "aster.workflow.task-board") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(99,102,241,0.16), rgba(59,130,246,0.12))",
          borderColor: "rgba(99,102,241,0.34)",
          color: "#6366f1",
        }}
      >
        <PanelsTopLeft className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  if (pluginId === "aster.skill.git-release-assistant") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(249,115,22,0.14), rgba(234,88,12,0.08))",
          borderColor: "rgba(249,115,22,0.28)",
        }}
      >
        <Icon height={iconSize} icon={fileTypeGit} width={iconSize} />
      </span>
    );
  }

  if (pluginId === "aster.skill.code-refactor-guard") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(59,130,246,0.14), rgba(37,99,235,0.08))",
          borderColor: "rgba(59,130,246,0.28)",
        }}
      >
        <Icon height={iconSize} icon={fileTypeTypescriptOfficial} width={iconSize} />
      </span>
    );
  }

  if (pluginId === "aster.tools.memory-mcp") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.16), rgba(5,150,105,0.10))",
          borderColor: "rgba(16,185,129,0.32)",
          color: "#059669",
        }}
      >
        <Icon height={iconSize - 1} icon={modelcontextprotocol} width={iconSize - 1} />
      </span>
    );
  }

  if (pluginId === "aster.tools.markdown-notes-kit") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(100,116,139,0.16), rgba(71,85,105,0.10))",
          borderColor: "rgba(100,116,139,0.30)",
        }}
      >
        <Icon height={iconSize} icon={fileTypeMarkdown} width={iconSize} />
      </span>
    );
  }

  if (pluginId === "aster.workflow.spec-driven-dev") {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(139,92,246,0.16), rgba(109,40,217,0.10))",
          borderColor: "rgba(139,92,246,0.32)",
          color: "#7c3aed",
        }}
      >
        <Icon height={iconSize - 1} icon={linear} width={iconSize - 1} />
      </span>
    );
  }

  if (sourceKind === "github") {
    return (
      <span
        aria-hidden="true"
        className={`${squircleClass} bg-[var(--app-panel-subtle)] text-[var(--app-foreground)]`}
      >
        <Icon height={iconSize - 1} icon={github} width={iconSize - 1} />
      </span>
    );
  }

  if (mcpCount > 0) {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.14), rgba(5,150,105,0.08))",
          borderColor: "rgba(16,185,129,0.28)",
          color: "#059669",
        }}
      >
        <Icon height={iconSize - 1} icon={modelcontextprotocol} width={iconSize - 1} />
      </span>
    );
  }

  if (skillCount > 0) {
    return (
      <span
        aria-hidden="true"
        className={squircleClass}
        style={{
          background: "linear-gradient(135deg, rgba(59,130,246,0.14), rgba(14,165,233,0.08))",
          borderColor: "rgba(59,130,246,0.28)",
          color: "#2563eb",
        }}
      >
        <Sparkles className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${squircleClass} bg-[var(--app-panel-subtle)] text-[var(--app-accent)]`}
    >
      <Puzzle className={size === "sm" ? "size-4 shrink-0" : "size-5 shrink-0"} />
    </span>
  );
}
