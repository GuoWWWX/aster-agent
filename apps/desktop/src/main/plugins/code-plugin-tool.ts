import { randomUUID } from "node:crypto";
import type { AgentPermissionTool, ConversationPermissionMode } from "@agent/protocol";
import type { RuntimeToolPermissionCategory } from "../agent/runtime-permission-policy.js";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { toolErrorContent } from "@agent/core";
import type { ModelMessageAttachment, ModelToolDefinition } from "@agent/core";
import { parseAndValidateJsonSchemaArguments } from "@agent/core";
import type { ToolExecution, ToolExecutionResult } from "../tools/project-tool-registry.js";
import type {
  ExternalCodePluginRuntime,
  ExternalCodeToolImage,
  ExternalCodeToolPermissionCategory,
  ExternalCodeToolReturn,
  RegisteredCodeTool,
} from "./code-plugin-runtime.js";
import type { AgentToolPlugin } from "./tool-plugin.js";

const EXTERNAL_CODE_PLUGIN_HOST_ID = "external.code-plugins";
const SUPPORTED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"]);
const MAX_RETURN_IMAGES = 4;

function defaultParametersSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> {
  if (schema !== undefined && schema.type === "object") {
    return schema;
  }
  return { additionalProperties: true, properties: {}, type: "object" };
}

function mapRuntimePermissionCategory(
  category: ExternalCodeToolPermissionCategory,
): RuntimeToolPermissionCategory {
  if (category === "read") return null;
  if (category === "write") return "patch-write";
  if (category === "exec") return "command-run";
  return "ask";
}

function mapApprovalPermissionTool(category: ExternalCodeToolPermissionCategory): AgentPermissionTool {
  if (category === "write") return "write_file";
  if (category === "network") return "web_search";
  return "run_command";
}

function toModelImageAttachments(
  toolName: string,
  images: readonly ExternalCodeToolImage[] | undefined,
): Extract<ModelMessageAttachment, { kind: "image" }>[] {
  if (images === undefined || images.length === 0) return [];
  const attachments: Extract<ModelMessageAttachment, { kind: "image" }>[] = [];
  for (const [index, image] of images.slice(0, MAX_RETURN_IMAGES).entries()) {
    const mimeRaw = image.mimeType.trim().toLowerCase();
    if (!SUPPORTED_MIME_TYPES.has(mimeRaw)) continue;
    const mimeType = mimeRaw === "image/jpg" ? "image/jpeg" : mimeRaw;
    const dataMatch = /^data:[^;]+;base64,(.+)$/iu.exec(image.data.trim());
    const data = dataMatch?.[1] ?? image.data.trim();
    if (data.length === 0) continue;
    const sizeBytes = Math.ceil(data.length * 0.75);
    const ext = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : mimeType === "image/gif" ? "gif" : "png";
    attachments.push({
      contextTokens: Math.min(8192, Math.max(1024, Math.ceil(sizeBytes / 2048))),
      data,
      id: randomUUID(),
      kind: "image",
      mimeType,
      name: image.name ?? `${toolName}-${index + 1}.${ext}`,
      projectPath: null,
      readState: "full",
      source: "generated",
      truncated: false,
    });
  }
  return attachments;
}

function normalizeCodeToolResult(toolName: string, outcome: ExternalCodeToolReturn): ToolExecutionResult {
  if (typeof outcome === "string") {
    return {
      content: outcome,
      isError: false,
      kind: "completed",
    };
  }
  if ("content" in outcome && (typeof outcome.content === "string" || (outcome.content !== null && typeof outcome.content === "object"))) {
    const structured = outcome as {
      content: string | Record<string, unknown>;
      images?: readonly ExternalCodeToolImage[];
      isError?: boolean;
    };
    const isError = structured.isError === true;
    const modelAttachments = isError ? [] : toModelImageAttachments(toolName, structured.images);
    const serialized = typeof structured.content === "string"
      ? JSON.stringify({
          ok: !isError,
          value: {
            output: structured.content,
            ...(modelAttachments.length > 0 ? { imageCount: modelAttachments.length } : {}),
          },
        })
      : JSON.stringify({
          ok: !isError,
          value: {
            ...structured.content,
            ...(modelAttachments.length > 0 ? { imageCount: modelAttachments.length } : {}),
          },
        });
    return {
      content: serialized,
      isError,
      kind: "completed",
      ...(modelAttachments.length > 0 ? { modelAttachments } : {}),
    };
  }
  return {
    content: JSON.stringify({ ok: true, value: outcome }),
    isError: false,
    kind: "completed",
  };
}

async function resolveWorkspacePathSafely(
  resolver: ((conversationId: string, projectId?: string) => Promise<string | null>) | undefined,
  conversationId: string,
  projectId: string | undefined,
): Promise<string | null> {
  if (resolver === undefined) return null;
  try {
    return await resolver(conversationId, projectId);
  } catch {
    return null;
  }
}

async function runWithPermissionGate(input: {
  args: Record<string, unknown>;
  context: RuntimeToolContext;
  permissionMode: ConversationPermissionMode;
  resolveWorkspaceRoot?: (conversationId: string, projectId?: string) => Promise<string | null>;
  tool: RegisteredCodeTool;
}): Promise<ToolExecution> {
  if (input.permissionMode === "read_only" && (input.tool.permissionCategory === "write" || input.tool.permissionCategory === "exec")) {
    throw new Error(`read_only 模式不允许执行需要 ${input.tool.permissionCategory} 权限的插件工具「${input.tool.qualifiedName}」。`);
  }

  const executeDirect = async (): Promise<ToolExecutionResult> => {
    const workspaceRoot = await resolveWorkspacePathSafely(
      input.resolveWorkspaceRoot,
      input.context.conversationId,
      input.context.projectId,
    );
    const outcome = await input.tool.execute(input.args, {
      conversationId: input.context.conversationId,
      ...(input.context.projectId === undefined ? {} : { projectId: input.context.projectId }),
      signal: input.context.signal,
      workspaceRoot,
    });
    return normalizeCodeToolResult(input.tool.qualifiedName, outcome);
  };

  if (input.tool.permissionCategory === "read" || input.permissionMode === "full_access") {
    return executeDirect();
  }

  return {
    action: {
      execute: executeDirect,
      pattern: JSON.stringify({
        arguments: input.args,
        pluginId: input.tool.pluginId,
        toolName: input.tool.localName,
      }),
      permissionTool: mapApprovalPermissionTool(input.tool.permissionCategory),
      rejectionMessage: `用户拒绝执行外部代码插件工具 ${input.tool.pluginName}/${input.tool.localName}。`,
    },
    content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }),
    isError: false,
    kind: "approved_action",
  };
}

/** Exposes enabled external code-plugin tools uniformly inside AgentRuntime. */
export function createExternalCodeToolPlugin(
  runtime: ExternalCodePluginRuntime,
  options?: {
    resolveWorkspaceRoot?: (conversationId: string, projectId?: string) => Promise<string | null>;
  },
): AgentToolPlugin<RuntimeToolContext> {
  return {
    id: EXTERNAL_CODE_PLUGIN_HOST_ID,
    allowedRoles: ["conversation", "team_member", "subagent"],
    isAvailable: () => runtime.listTools().length > 0,
    matchesToolName: (toolName) => runtime.hasTool(toolName),
    permissionCategory: (toolName) => {
      const tool = runtime.getTool(toolName);
      return tool === undefined ? null : mapRuntimePermissionCategory(tool.permissionCategory);
    },
    requiredSkill: (toolName) => runtime.getTool(toolName)?.requiredSkill ?? null,
    getPromptSummary: () => runtime.getPromptSummary(),
    getDeferredToolkits: () => {
      const tools = runtime.listTools();
      if (tools.length === 0) return [];
      const byPlugin = new Map<string, RegisteredCodeTool[]>();
      for (const tool of tools) {
        const list = byPlugin.get(tool.pluginId) ?? [];
        list.push(tool);
        byPlugin.set(tool.pluginId, list);
      }
      return [...byPlugin.entries()].map(([pluginId, pluginTools]) => {
        const pluginName = pluginTools[0]?.pluginName ?? pluginId;
        const previewNames = pluginTools.slice(0, 4).map((t) => t.localName).join(", ");
        const moreCount = pluginTools.length > 4 ? ` 等 ${pluginTools.length} 个工具` : "";
        const linkedSkillIds = [
          ...new Set(
            pluginTools
              .map((t) => t.requiredSkill)
              .filter((skill): skill is string => typeof skill === "string" && skill.trim().length > 0),
          ),
        ];
        return {
          ...(linkedSkillIds.length === 0 ? {} : { linkedSkillIds }),
          summary: `外部代码插件 · ${previewNames}${moreCount}`,
          title: `插件: ${pluginName}`,
          toolNames: pluginTools.map((t) => t.qualifiedName),
          toolkitId: `plugin:${pluginId}`,
        };
      });
    },
    getDefinitions: (): readonly ModelToolDefinition[] =>
      runtime.listTools().map((tool) => ({
        description: `[Plugin ${tool.pluginId}] ${tool.description}`,
        name: tool.qualifiedName,
        parameters: defaultParametersSchema(tool.parameters),
      })),
    getExecutionPolicy: ({ toolName }) => {
      const tool = runtime.getTool(toolName);
      if (tool?.executionPolicy !== undefined) return tool.executionPolicy;
      return tool?.permissionCategory === "read" ? { group: "read", kind: "parallel" } : { kind: "serial" };
    },
    onRunFinished: async ({ conversationId }) => {
      if (!runtime.hasRunFinishedHandlers()) return;
      const workspaceRoot = await resolveWorkspacePathSafely(
        options?.resolveWorkspaceRoot,
        conversationId,
        undefined,
      );
      await runtime.onRunFinished({ conversationId, workspaceRoot });
    },
    disposeConversation: (conversationId) => runtime.disposeConversation(conversationId),
    execute: async ({ context, rawArguments, toolName }) => {
      try {
        context.signal.throwIfAborted();
        const tool = runtime.getTool(toolName);
        if (tool === undefined) {
          throw new Error(`Unknown external plugin tool: ${toolName}`);
        }
        const args = parseAndValidateJsonSchemaArguments(
          defaultParametersSchema(tool.parameters),
          rawArguments,
          {
            manualHint: `参数格式或用法不确定时，可先调用 get_tool_manual({ toolName: "${tool.qualifiedName}" }) 查看简明手册。`,
            toolName: tool.qualifiedName,
          },
        );
        return await runWithPermissionGate({
          args,
          context,
          permissionMode: context.permissionMode,
          ...(options?.resolveWorkspaceRoot === undefined ? {} : { resolveWorkspaceRoot: options.resolveWorkspaceRoot }),
          tool,
        });
      } catch (error) {
        if (context.signal.aborted) throw error;
        return {
          content: toolErrorContent(error, `tool:${toolName}`),
          isError: true,
          kind: "completed",
        };
      }
    },
  };
}
