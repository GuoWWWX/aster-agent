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
import { Monitor, Palette, Puzzle, Sparkles } from "lucide-react";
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
  skillCount = 0,
  sourceKind,
  themeAccent,
  themeCanvas,
}: {
  category?: PluginMarketplaceCategory | undefined;
  mcpCount?: number | undefined;
  pluginId: string;
  skillCount?: number | undefined;
  sourceKind?: PluginSource["kind"] | undefined;
  themeAccent?: string | undefined;
  themeCanvas?: string | undefined;
}): ReactElement {
  if (pluginId === "builtin.office") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background:
            "linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(22,163,74,0.10) 50%, rgba(234,88,12,0.12) 100%)",
          borderColor: "rgba(59,130,246,0.28)",
        }}
      >
        <span className="relative flex h-6 w-9 items-center justify-center">
          <span className="absolute left-0.5 top-1 -rotate-6 drop-shadow-xs">
            <Icon height={16} icon={fileTypeWord} width={16} />
          </span>
          <span className="absolute right-0.5 top-1 rotate-6 drop-shadow-xs">
            <Icon height={16} icon={fileTypePowerpoint} width={16} />
          </span>
          <span className="relative z-10 translate-y-1 drop-shadow-sm">
            <Icon height={18} icon={fileTypeExcel} width={18} />
          </span>
        </span>
      </span>
    );
  }

  if (pluginId === "builtin.browser") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(14,165,233,0.16), rgba(37,99,235,0.10))",
          borderColor: "rgba(14,165,233,0.32)",
          color: "#0284c7",
        }}
      >
        <Icon height={22} icon={googlechrome} width={22} />
      </span>
    );
  }

  if (pluginId === "builtin.computer-use") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(99,102,241,0.16), rgba(139,92,246,0.10))",
          borderColor: "rgba(99,102,241,0.32)",
          color: "#6366f1",
        }}
      >
        <Monitor className="size-5 shrink-0" />
      </span>
    );
  }

  if (pluginId === "builtin.app-manual") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(245,158,11,0.16), rgba(217,119,6,0.10))",
          borderColor: "rgba(245,158,11,0.34)",
          color: "#d97706",
        }}
      >
        <Icon height={21} icon={gitbook} width={21} />
      </span>
    );
  }

  if (category === "theme" || themeAccent !== undefined) {
    const accent = themeAccent ?? "#38bdf8";
    const canvas = themeCanvas ?? "rgba(56,189,248,0.14)";
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          backgroundColor: canvas,
          borderColor: accent,
          color: accent,
        }}
      >
        <Palette className="size-5 shrink-0" />
      </span>
    );
  }

  if (pluginId === "aster.skill.git-release-assistant") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(249,115,22,0.14), rgba(234,88,12,0.08))",
          borderColor: "rgba(249,115,22,0.28)",
        }}
      >
        <Icon height={22} icon={fileTypeGit} width={22} />
      </span>
    );
  }

  if (pluginId === "aster.skill.code-refactor-guard") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(59,130,246,0.14), rgba(37,99,235,0.08))",
          borderColor: "rgba(59,130,246,0.28)",
        }}
      >
        <Icon height={22} icon={fileTypeTypescriptOfficial} width={22} />
      </span>
    );
  }

  if (pluginId === "aster.tools.memory-mcp") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.16), rgba(5,150,105,0.10))",
          borderColor: "rgba(16,185,129,0.32)",
          color: "#059669",
        }}
      >
        <Icon height={21} icon={modelcontextprotocol} width={21} />
      </span>
    );
  }

  if (pluginId === "aster.tools.markdown-notes-kit") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(100,116,139,0.16), rgba(71,85,105,0.10))",
          borderColor: "rgba(100,116,139,0.30)",
        }}
      >
        <Icon height={22} icon={fileTypeMarkdown} width={22} />
      </span>
    );
  }

  if (pluginId === "aster.workflow.spec-driven-dev") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(139,92,246,0.16), rgba(109,40,217,0.10))",
          borderColor: "rgba(139,92,246,0.32)",
          color: "#7c3aed",
        }}
      >
        <Icon height={21} icon={linear} width={21} />
      </span>
    );
  }

  if (sourceKind === "github") {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle bg-[var(--app-panel-subtle)] text-[var(--app-foreground)]"
      >
        <Icon height={21} icon={github} width={21} />
      </span>
    );
  }

  if (mcpCount > 0) {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(16,185,129,0.14), rgba(5,150,105,0.08))",
          borderColor: "rgba(16,185,129,0.28)",
          color: "#059669",
        }}
      >
        <Icon height={21} icon={modelcontextprotocol} width={21} />
      </span>
    );
  }

  if (skillCount > 0) {
    return (
      <span
        aria-hidden="true"
        className="plugin-logo-squircle"
        style={{
          background: "linear-gradient(135deg, rgba(59,130,246,0.14), rgba(14,165,233,0.08))",
          borderColor: "rgba(59,130,246,0.28)",
          color: "#2563eb",
        }}
      >
        <Sparkles className="size-5 shrink-0" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="plugin-logo-squircle bg-[var(--app-panel-subtle)] text-[var(--app-accent)]"
    >
      <Puzzle className="size-5 shrink-0" />
    </span>
  );
}
