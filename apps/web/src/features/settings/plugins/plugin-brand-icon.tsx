import type { PluginMarketplaceCategory, PluginSource } from "@agent/protocol";
import github from "@iconify-icons/simple-icons/github";
import modelcontextprotocol from "@iconify-icons/simple-icons/modelcontextprotocol";
import fileTypeExcel from "@iconify-icons/vscode-icons/file-type-excel";
import fileTypeGit from "@iconify-icons/vscode-icons/file-type-git";
import fileTypePdf from "@iconify-icons/vscode-icons/file-type-pdf2";
import fileTypePowerpoint from "@iconify-icons/vscode-icons/file-type-powerpoint";
import fileTypeWord from "@iconify-icons/vscode-icons/file-type-word";
import { Icon } from "@iconify/react";
import { PanelsTopLeft } from "lucide-react";
import type { ReactElement } from "react";

import appsLogo from "./brand-assets/apps.svg";
import bookOpenLogo from "./brand-assets/book-open.svg";
import clipboardTaskLogo from "./brand-assets/clipboard-task.svg";
import codeLogo from "./brand-assets/code.svg";
import contentViewLogo from "./brand-assets/content-view.svg";
import dataBarVerticalAscendingLogo from "./brand-assets/data-bar-vertical-ascending.svg";
import databaseLogo from "./brand-assets/database.svg";
import globeLogo from "./brand-assets/globe.svg";
import laptopLogo from "./brand-assets/laptop.svg";
import notebookLogo from "./brand-assets/notebook.svg";
import officeLogo from "./brand-assets/office.svg";
import orgLogo from "./brand-assets/org.svg";
import puzzlePieceLogo from "./brand-assets/puzzle-piece.svg";
import terminalLogo from "./brand-assets/terminal.svg";

const LOGOS: Readonly<Record<string, string>> = {
  "builtin.office": officeLogo,
  "builtin.preview-libraries": appsLogo,
  "builtin.browser": globeLogo,
  "builtin.computer-use": laptopLogo,
  "builtin.terminal": terminalLogo,
  "builtin.app-manual": bookOpenLogo,
  "builtin.usage-telemetry": dataBarVerticalAscendingLogo,
  "aster.tools.local-browser-cdp": contentViewLogo,
  "aster.workflow.task-board": clipboardTaskLogo,
  "aster.skill.code-refactor-guard": codeLogo,
  "aster.tools.memory-mcp": databaseLogo,
  "aster.tools.markdown-notes-kit": notebookLogo,
  "aster.workflow.spec-driven-dev": orgLogo,
};

const OFFICE_FORMATS = [
  { icon: fileTypeWord, label: "Word .docx" },
  { icon: fileTypeExcel, label: "Excel .xlsx" },
  { icon: fileTypePowerpoint, label: "PPT .pptx" },
  { icon: fileTypePdf, label: "PDF .pdf" },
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
  const theme = category === "theme" || themeAccent !== undefined;
  const logo = Object.hasOwn(LOGOS, pluginId) ? LOGOS[pluginId] : undefined;
  const brand = pluginId === "aster.skill.git-release-assistant" ? fileTypeGit
    : sourceKind === "github" ? github : mcpCount > 0 ? modelcontextprotocol : null;
  const pixels = { sm: 26, md: 30, lg: 36 }[size];
  return (
    <span
      aria-hidden="true"
      className="plugin-brand-icon"
      data-size={size}
      style={theme ? { backgroundColor: themeCanvas, color: themeAccent } : undefined}
    >
      {theme ? <PanelsTopLeft size={pixels - 5} strokeWidth={1.7} />
        : !logo && brand ? <Icon icon={brand} height={pixels} width={pixels} />
        : <img alt="" draggable={false} src={logo ?? (skillCount > 0 ? bookOpenLogo : puzzlePieceLogo)} />}
    </span>
  );
}
