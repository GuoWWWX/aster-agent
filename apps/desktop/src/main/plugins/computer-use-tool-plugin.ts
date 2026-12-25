import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { getComputerUseExecutionPolicy, type ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { parseToolArguments } from "@agent/core";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "./tool-plugin.js";

const COMPUTER_USE_SKILL_EXITS = new Set(["status", "stop", "list", "open_application", "displays", "clear_annotations"]);

/** Adapts desktop ComputerUseTool to the unified AgentToolPlugin contract. */
export function adaptComputerUseToolPlugin(
  computerUseTool: ComputerUseTool,
): AgentToolPlugin<RuntimeToolContext> {
  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.computerUse,
    allowedRoles: ["conversation", "team_member", "subagent"],
    disclosure: {
      linkedSkillIds: ["computer-use"],
      mode: "deferred",
      summary: "控制本机桌面窗口、UIA 控件直调、键鼠输入、截图与屏幕标注",
      title: "桌面控制",
      toolkitId: "desktop-control",
    },
    permissionCategory: "computer-control",
    matchesToolName: (toolName) => toolName === "computer_use",
    requiredSkill: (toolName, rawArguments) => {
      if (toolName !== "computer_use") return null;
      const { action } = parseToolArguments(rawArguments);
      return typeof action === "string" && COMPUTER_USE_SKILL_EXITS.has(action)
        ? null
        : "computer-use";
    },
    getDefinitions: () => computerUseTool.getDefinitions(),
    getExecutionPolicy: ({ rawArguments }) => getComputerUseExecutionPolicy(rawArguments),
    execute: ({ context, rawArguments }) => computerUseTool.execute(rawArguments, context.signal, {
      conversationId: context.conversationId,
      runId: context.runId,
    }),
    onRunFinished: ({ signal }) => {
      computerUseTool.releaseRun(signal);
    },
  };
}
