import type {
  ConversationContextUsage,
  PluginCommandSlot,
  PluginConfigValues,
  PluginTrustTier,
} from "@agent/protocol";
import type { IconButtonMotion } from "@agent/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactElement } from "react";
import type { AgentClient } from "@agent/client";
import type { ActivityView } from "../../stores/workbench-ui-store.js";

export type ActivityPageExtension = {
  activity: ActivityView;
  icon: LucideIcon;
  iconMotion?: IconButtonMotion | undefined;
  id: string;
  label: string;
  order?: number | undefined;
  pluginId: string;
};

export type FileViewerExtensionProps = {
  truncated?: boolean;
  agentClient?: AgentClient | undefined;
  content: string | null;
  contentRevision?: number | undefined;
  filePath: string;
  headerActionsContainer?: HTMLElement | null | undefined;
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

export type ToolRendererIconProps = {
  rawArguments?: string | null | undefined;
  rawResult?: string | null | undefined;
  toolName: string;
};

export type ToolRendererExtension = {
  icon?: ((props: ToolRendererIconProps) => ReactElement | null) | ReactElement | undefined;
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

export type ConversationWidgetSlot =
  | "conversation-header"
  | "composer-toolbar"
  | "composer-footer";

export type ConversationWidgetContext = {
  active: boolean;
  config?: PluginConfigValues | undefined;
  contextWindowTokens: number;
  conversationId: string;
  isGroupChat: boolean;
  modelName: string | null;
  providerUsage: ConversationContextUsage | null;
  showContextUsage: boolean;
  slot: ConversationWidgetSlot;
  usage: ConversationContextUsage | null;
};

export type ConversationWidgetExtension = {
  id: string;
  order?: number | undefined;
  pluginId: string;
  render: (props: ConversationWidgetContext) => ReactElement | null;
  slots: readonly ConversationWidgetSlot[];
  title: string;
};

export type ThemePreviewPalette = {
  accent: string;
  canvas: string;
  foreground: string;
  panel: string;
  rightPanel?: string | undefined;
  titlebar?: string | undefined;
};

export type ThemeExtension = {
  baseAppearance: "light" | "dark";
  darkPreview?: ThemePreviewPalette | undefined;
  darkTokens?: Readonly<Record<string, string>> | undefined;
  description?: string | undefined;
  id: string;
  lightPreview?: ThemePreviewPalette | undefined;
  lightTokens?: Readonly<Record<string, string>> | undefined;
  name: string;
  pluginId: string;
  pluginName: string;
  preview?: ThemePreviewPalette | undefined;
  tokens: Readonly<Record<string, string>>;
  trustTier: PluginTrustTier;
};

export type WorkbenchExtension = {
  activityPages?: readonly ActivityPageExtension[] | undefined;
  commands?: readonly CommandExtension[] | undefined;
  conversationWidgets?: readonly ConversationWidgetExtension[] | undefined;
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
  activityPages: readonly ActivityPageExtension[];
  commands: readonly CommandExtension[];
  conversationWidgets: readonly ConversationWidgetExtension[];
  extensions: readonly WorkbenchExtension[];
  fileViewers: readonly FileViewerExtension[];
  pluginConfigs: Readonly<Record<string, PluginConfigValues>>;
  pluginsSynced: boolean;
  themes: readonly ThemeExtension[];
  toolRenderers: readonly ToolRendererExtension[];
  workspaceTabs: readonly WorkspaceTabExtension[];
};

export type ExtensionDisposable = {
  dispose: () => void;
};
