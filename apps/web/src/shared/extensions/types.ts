import type { PluginCommandSlot, PluginTrustTier } from "@agent/protocol";
import type { ReactElement } from "react";
import type { AgentClient } from "../../runtime/index.js";

export type FileViewerExtensionProps = {
  agentClient?: AgentClient | undefined;
  content: string | null;
  contentRevision?: number | undefined;
  filePath: string;
  isDark?: boolean | undefined;
  onReload?: (() => void) | undefined;
  onSave?: ((nextContent: string) => Promise<void> | void) | undefined;
  projectId?: string | undefined;
  readOnly: boolean;
};

export type FileViewerExtension = {
  editable: boolean;
  extensions: readonly string[];
  id: string;
  priority?: number | undefined;
  render: (props: FileViewerExtensionProps) => ReactElement;
  title: string;
};

export type WorkspaceTabExtensionProps = {
  conversationId: string | null;
  projectId: string | null;
};

export type WorkspaceTabExtension = {
  icon?: ReactElement | undefined;
  id: string;
  render: (props: WorkspaceTabExtensionProps) => ReactElement;
  singleton?: boolean | undefined;
  title: string;
};

export type ToolRendererExtensionProps = {
  onOpenProjectFile?: ((path: string) => void) | undefined;
  rawArguments: string;
  rawResult: string | null;
  status: string;
  toolName: string;
};

export type ToolRendererExtension = {
  id: string;
  render: (props: ToolRendererExtensionProps) => ReactElement;
  title?: string | undefined;
  toolNames: readonly string[];
};

export type CommandExtension = {
  description?: string | undefined;
  id: string;
  run: () => Promise<void> | void;
  shortcut?: string | undefined;
  slot?: PluginCommandSlot | undefined;
  title: string;
};

export type ThemeExtension = {
  baseAppearance: "light" | "dark";
  description?: string | undefined;
  id: string;
  name: string;
  pluginId: string;
  pluginName: string;
  preview?: {
    accent: string;
    canvas: string;
    foreground: string;
    panel: string;
  } | undefined;
  tokens: Readonly<Record<string, string>>;
  trustTier: PluginTrustTier;
};

export type WorkbenchExtension = {
  commands?: readonly CommandExtension[] | undefined;
  fileViewers?: readonly FileViewerExtension[] | undefined;
  id: string;
  name: string;
  themes?: readonly ThemeExtension[] | undefined;
  toolRenderers?: readonly ToolRendererExtension[] | undefined;
  trustTier: PluginTrustTier;
  version: string;
  workspaceTabs?: readonly WorkspaceTabExtension[] | undefined;
};

export type ExtensionSnapshot = {
  commands: readonly CommandExtension[];
  extensions: readonly WorkbenchExtension[];
  fileViewers: readonly FileViewerExtension[];
  themes: readonly ThemeExtension[];
  toolRenderers: readonly ToolRendererExtension[];
  workspaceTabs: readonly WorkspaceTabExtension[];
};

export type ExtensionDisposable = {
  dispose: () => void;
};
