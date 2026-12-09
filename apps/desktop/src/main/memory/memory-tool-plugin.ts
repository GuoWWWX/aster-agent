import { z } from "zod";
import { memoryCategorySchema, type CompanionProfile } from "@agent/protocol";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { defineToolPlugin, type AgentToolPlugin } from "../plugins/tool-plugin.js";
import type { MemoryController } from "./memory-controller.js";

const manageMemoryArgsSchema = z
  .object({
    action: z.enum(["list", "search", "upsert", "delete"]),
    scope: z.enum(["global", "companion"]).optional(),
    category: memoryCategorySchema.optional(),
    content: z.string().trim().min(1).max(1_000).optional(),
    entryId: z.string().trim().min(1).max(100).optional(),
    pinned: z.boolean().optional(),
    query: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

/** Exposes Markdown long-term memory read/write/search tools when Memory is enabled. */
export function createMemoryToolPlugin(deps: {
  getController: () => MemoryController | null;
  getCompanionByConversationId: (conversationId: string) => CompanionProfile | null;
}): AgentToolPlugin<RuntimeToolContext> {
  return defineToolPlugin({
    id: "builtin.memory",
    name: "manage_memory",
    allowedRoles: ["conversation", "quick_coordinator"],
    disclosure: {
      mode: "deferred",
      summary: "读取、检索、写入或删除跨对话持久化的 Markdown 长期记忆",
      title: "长期记忆",
      toolkitId: "memory",
    },
    executionPolicy: (input) => {
      try {
        const parsed = manageMemoryArgsSchema.safeParse(JSON.parse(input.rawArguments));
        if (parsed.success && (parsed.data.action === "list" || parsed.data.action === "search")) {
          return { group: "read", kind: "parallel" };
        }
      } catch {
        // Default to serial on invalid arguments.
      }
      return { kind: "serial" };
    },
    description:
      "Read, search, save, or delete durable long-term memories (stored as Markdown documents, no vector DB required). Respect allowModelAutoSave and store only durable preferences, facts, rules, or lessons.",
    parameters: manageMemoryArgsSchema,
    isAvailable: () => deps.getController()?.getConfiguration().memory.enabled === true,
    onRunFinished: ({ conversationId }) => {
      deps.getController()?.recordCompletedRun(conversationId);
    },
    execute: ({ args, context }) => {
      const controller = deps.getController();
      if (controller === null) throw new Error("长期记忆服务尚未就绪。");
      const config = controller.getConfiguration();
      if (!config.memory.enabled) {
        throw new Error("长期记忆功能未开启，可在「设置 → 个性化与记忆」中手动开启。");
      }

      const companion = deps.getCompanionByConversationId(context.conversationId);
      const resolvedScope = args.scope === "companion" && companion === null
        ? "global"
        : args.scope ?? (companion === null ? "global" : "companion");
      const companionId = resolvedScope === "companion" ? companion?.id ?? null : null;

      switch (args.action) {
        case "list": {
          const entries = controller.listEntries({
            ...(args.category === undefined ? {} : { category: args.category }),
            ...(resolvedScope === "companion" && companionId !== null ? { companionId } : {}),
            scope: resolvedScope,
          });
          return { entries, scope: resolvedScope };
        }
        case "search": {
          if (args.query === undefined) throw new Error("search 需要提供 query 关键词。");
          const entries = controller.searchEntries({
            ...(resolvedScope === "companion" && companionId !== null ? { companionId } : {}),
            limit: 12,
            query: args.query,
            scope: resolvedScope,
          });
          return { entries, query: args.query, scope: resolvedScope };
        }
        case "upsert": {
          if (context.permissionMode === "read_only") {
            throw new Error("read_only 模式不允许修改或写入长期记忆。");
          }
          if (!config.memory.allowModelAutoSave) {
            throw new Error("用户已关闭「允许对话中自动记录长期记忆」，目前仅支持读取或检索现有记忆。");
          }
          if (args.content === undefined) throw new Error("upsert 需要提供 content。");
          const saved = controller.saveEntry({
            ...(args.entryId === undefined ? {} : { id: args.entryId }),
            category: args.category ?? "fact",
            companionId,
            content: args.content,
            ...(args.pinned === undefined ? {} : { pinned: args.pinned }),
            scope: resolvedScope,
            source: "assistant",
          });
          return { saved };
        }
        case "delete": {
          if (context.permissionMode === "read_only") {
            throw new Error("read_only 模式不允许删除长期记忆。");
          }
          if (!config.memory.allowModelAutoSave) {
            throw new Error("用户已关闭「允许对话中自动记录长期记忆」，无法自动删除条目。");
          }
          if (args.entryId === undefined) throw new Error("delete 需要提供 entryId。");
          const scopedEntries = controller.listEntries({
            ...(resolvedScope === "companion" && companionId !== null ? { companionId } : {}),
            scope: resolvedScope,
          });
          if (!scopedEntries.some((entry) => entry.id === args.entryId)) {
            throw new Error(`当前记忆范围内未找到条目：${args.entryId}`);
          }
          controller.deleteEntry({ id: args.entryId });
          return { deleted: true, entryId: args.entryId };
        }
      }
    },
  });
}
