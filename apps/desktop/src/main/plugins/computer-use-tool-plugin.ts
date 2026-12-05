import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import type { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { parseToolArguments } from "../model/tool-arguments.js";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "./tool-plugin.js";

const COMPUTER_USE_SKILL_EXITS = new Set(["status", "stop", "list"]);

/** Adapts desktop ComputerUseTool to the unified AgentToolPlugin contract. */
export function adaptComputerUseToolPlugin(
  computerUseTool: ComputerUseTool,
): AgentToolPlugin<RuntimeToolContext> {
  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.computerUse,
    allowedRoles: ["conversation", "team_member", "subagent"],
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
    getExecutionPolicy: () => ({ kind: "serial" }),
    execute: ({ context, rawArguments }) => computerUseTool.execute(rawArguments, context.signal),
    onRunFinished: ({ signal }) => {
      computerUseTool.releaseRun(signal);
    },
  };
}
