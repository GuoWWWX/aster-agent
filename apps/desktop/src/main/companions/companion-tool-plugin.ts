import { z } from "zod";
import { scheduledTaskRecurrenceSchema } from "@agent/protocol";
import { defineToolPlugin, type AgentToolPlugin } from "../plugins/tool-plugin.js";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import type { ProjectRegistry } from "@agent/core";
import type { ScheduledTaskController } from "../schedules/scheduled-task-controller.js";
import type { CompanionController } from "./companion-controller.js";

const manageWatchersArgsSchema = z
  .object({
    action: z.enum(["list", "create_watcher", "toggle_watcher", "delete_watcher", "create_schedule", "delete_schedule"]),
    watcherId: z.string().uuid().optional(),
    scheduleId: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    channel: z.enum(["wechat", "email", "custom"]).optional(),
    watchPath: z.string().trim().min(1).max(2_000).optional(),
    pollUrl: z.string().url().max(2_000).optional(),
    intervalSeconds: z.number().int().min(15).max(86_400).optional(),
    prompt: z.string().trim().min(1).max(10_000).optional(),
    projectId: z.string().uuid().nullable().optional(),
    recurrence: scheduledTaskRecurrenceSchema.optional(),
  })
  .strict();

/** Exposes authorized project scope + watcher & schedule management tools to Global Companions. */
export function createCompanionToolPlugin(deps: {
  getController: () => CompanionController | null;
  getScheduledTasks: () => ScheduledTaskController | null;
  projects: Pick<ProjectRegistry, "listProjects">;
}): AgentToolPlugin<RuntimeToolContext> {
  return defineToolPlugin({
    id: "builtin.companion",
    name: "manage_companion_watchers",
    allowedRoles: ["conversation", "quick_coordinator"],
    description:
      "Inspect and manage this Global Companion's event listeners (file_watch, http_poll, channel_webhook) and scheduled tasks (create_schedule / delete_schedule).",
    parameters: manageWatchersArgsSchema,
    isAvailable: ({ conversationId }) => {
      if (conversationId === undefined) return false;
      const companion = deps.getController()?.findCompanionByConversationId(conversationId);
      return companion != null;
    },
    getPromptSummary: ({ conversationId }) => {
      if (conversationId === undefined) return null;
      const controller = deps.getController();
      const companion = controller?.findCompanionByConversationId(conversationId) ?? null;
      if (companion === null) return null;

      const allProjects = deps.projects.listProjects();
      const allowedProjects = companion.projectScope.mode === "all"
        ? allProjects
        : allProjects.filter((p) => companion.projectScope.mode === "selected" && companion.projectScope.projectIds.includes(p.id));
      const projectListText = allowedProjects.length === 0
        ? "(当前尚未配置授权项目)"
        : allowedProjects.map((p) => `- ${p.name} (projectId: ${p.id}, rootPath: ${p.rootPath})`).join("\n");

      const watchers = controller?.getState().watchers.filter((w) => w.companionId === companion.id) ?? [];
      const watcherSummary = watchers.length === 0
        ? "暂无监听器。"
        : watchers.map((w) => `- ${w.name} [${w.trigger.kind}] 状态=${w.status} (id: ${w.id})`).join("\n");

      return [
        `## 常驻全局助手身份：${companion.name}`,
        companion.role.length > 0 ? `定位：${companion.role}` : "",
        `授权本地项目范围（${companion.projectScope.mode === "all" ? "全部项目" : "指定项目"}）：`,
        projectListText,
        "执行跨项目任务时，请调用 spawn_subagent 并传入目标项目的 projectId；你可以同时向多个项目派发子智能体并汇总结果。",
        `当前监听器：\n${watcherSummary}`,
      ]
        .filter((line) => line.length > 0)
        .join("\n");
    },
    execute: ({ args, context }) => {
      const controller = deps.getController();
      if (controller === null) throw new Error("常驻助手服务尚未就绪。");
      const companion = controller.findCompanionByConversationId(context.conversationId);
      if (companion === null) throw new Error("当前对话不是全局常驻助手会话。");
      if (args.action !== "list" && context.permissionMode === "read_only") {
        throw new Error("read_only 模式不允许修改智能助手监听器或定时任务。");
      }

      switch (args.action) {
        case "list": {
          const watchers = controller.getState().watchers.filter((w) => w.companionId === companion.id);
          const schedules = deps.getScheduledTasks()?.list().filter(task => task.ownerCompanionId === companion.id) ?? [];
          return { watchers, schedules };
        }
        case "create_watcher": {
          if (args.name === undefined || args.prompt === undefined) {
            throw new Error("create_watcher 需要提供 name 与 prompt。");
          }
          if (
            args.projectId !== undefined
            && args.projectId !== null
            && !controller.canAccessProject(context.conversationId, args.projectId)
          ) {
            throw new Error("目标项目不在当前智能助手的授权范围内。");
          }
          const trigger = args.watchPath !== undefined
            ? { kind: "file_watch" as const, path: args.watchPath, debounceMs: 1_500 }
            : args.pollUrl !== undefined
              ? { kind: "http_poll" as const, url: args.pollUrl, intervalSeconds: args.intervalSeconds ?? 60 }
              : { kind: "channel_webhook" as const, channel: args.channel ?? ("custom" as const) };
          return controller.saveWatcher({
            companionId: companion.id,
            enabled: args.enabled ?? true,
            name: args.name,
            projectId: args.projectId ?? null,
            promptTemplate: args.prompt,
            trigger,
          });
        }
        case "toggle_watcher": {
          if (args.watcherId === undefined) throw new Error("toggle_watcher 需要提供 watcherId。");
          const existing = controller.getState().watchers.find((w) => w.id === args.watcherId && w.companionId === companion.id);
          if (existing === undefined) throw new Error("未找到对应的监听器。");
          return controller.saveWatcher({
            id: existing.id,
            companionId: existing.companionId,
            enabled: args.enabled ?? !existing.enabled,
            name: existing.name,
            projectId: existing.projectId,
            promptTemplate: existing.promptTemplate,
            trigger: existing.trigger,
          });
        }
        case "delete_watcher": {
          if (args.watcherId === undefined) throw new Error("delete_watcher 需要提供 watcherId。");
          const existing = controller.getState().watchers.find((w) => w.id === args.watcherId && w.companionId === companion.id);
          if (existing === undefined) throw new Error("未找到对应的监听器。");
          controller.deleteWatcher({ id: existing.id });
          return { deleted: true, watcherId: existing.id };
        }
        case "create_schedule": {
          const schedules = deps.getScheduledTasks();
          if (schedules === null) throw new Error("定时任务控制器尚未就绪。");
          if (args.name === undefined || args.prompt === undefined || args.recurrence === undefined) {
            throw new Error("create_schedule 需要提供 name、prompt 与 recurrence。");
          }
          if (
            args.projectId !== undefined
            && args.projectId !== null
            && !controller.canAccessProject(context.conversationId, args.projectId)
          ) {
            throw new Error("目标项目不在当前智能助手的授权范围内。");
          }
          return schedules.save({
            agentId: null,
            enabled: args.enabled ?? true,
            name: args.name,
            permissionMode: companion.permissionMode,
            projectId: args.projectId ?? null,
            prompt: args.prompt,
            recurrence: args.recurrence,
          }, companion.id);
        }
        case "delete_schedule": {
          const schedules = deps.getScheduledTasks();
          if (schedules === null) throw new Error("定时任务控制器尚未就绪。");
          if (args.scheduleId === undefined) throw new Error("delete_schedule 需要提供 scheduleId。");
          if (!schedules.list().some(task => task.id === args.scheduleId && task.ownerCompanionId === companion.id)) {
            throw new Error("未找到当前助手创建的定时任务。");
          }
          schedules.delete(args.scheduleId);
          return { deleted: true, scheduleId: args.scheduleId };
        }
      }
    },
  });
}
