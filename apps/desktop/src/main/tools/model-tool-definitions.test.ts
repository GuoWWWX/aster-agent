import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AgentCommunicationTool } from "../agent/agent-communication-tool.js";
import { SubagentTool } from "../agent/subagent-tool.js";
import { QuickCoordinationTool } from "../agent/quick-coordination-tool.js";
import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import { TeamWorkItemTool } from "../agent/team-work-item-tool.js";
import { TaskListTool } from "../tasks/task-list-tool.js";
import { ProjectRegistry } from "@agent/core";
import { ProjectToolRegistry } from "./project-tool-registry.js";
import { withConciseToolHelp } from "./model-tool-help.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function definition(
  definitions: readonly ModelToolDefinition[],
  name: string,
): ModelToolDefinition {
  const result = definitions.find((candidate) => candidate.name === name);
  if (result === undefined) throw new Error(`Missing tool definition: ${name}`);
  return result;
}

function property(
  definitions: readonly ModelToolDefinition[],
  toolName: string,
  propertyName: string,
): Record<string, unknown> {
  const properties = definition(definitions, toolName).parameters.properties;
  if (!isRecord(properties) || !isRecord(properties[propertyName])) {
    throw new Error(`Missing ${toolName}.${propertyName} parameter definition.`);
  }
  return properties[propertyName];
}

describe("model tool definitions", () => {
  it("generates provider-neutral input JSON Schema from the execution schema", () => {
    const parameters = modelToolParameters(z.object({
      id: z.string().uuid(),
      limit: z.number().int().min(1).default(20),
    }).strict());

    expect(parameters).not.toHaveProperty("$schema");
    expect(parameters).toMatchObject({
      additionalProperties: false,
      properties: {
        id: { format: "uuid", type: "string" },
        limit: { default: 20, minimum: 1, type: "integer" },
      },
      required: ["id"],
      type: "object",
    });
  });

  it("shortens the common model tools without changing validation or queued manifests", () => {
    const database = new AgentDatabase(":memory:");
    try {
      const full = [
        ...new TaskListTool(database).getDefinitions(),
        ...new TeamWorkItemTool(database, () => null, () => null).getDefinitions(),
        ...new ProjectToolRegistry(new ProjectRegistry()).getDefinitions(),
      ];
      const original = JSON.stringify(full);
      const compact = full.map(withConciseToolHelp);
      const constraints = (items: readonly ModelToolDefinition[]) =>
        JSON.stringify(items, (key, value: unknown) => key === "description" && typeof value === "string" ? "" : value);
      expect(constraints(compact)).toEqual(constraints(full));
      expect(JSON.stringify(full)).toBe(original);
      expect(JSON.stringify(compact).length).toBeLessThan(original.length - 2_500);
      const submit = definition(compact, "submit_team_work_item");
      expect(JSON.stringify(submit).length).toBeLessThan(JSON.stringify(definition(full, submit.name)).length - 500);
      expect(submit.description).toContain("explicit");
      expect(property(compact, submit.name, "providerId").description).toContain("modelId");
      expect(property(compact, submit.name, "reasoning").description).toContain("null");
      expect(definition(compact, "run_command").description).toContain("SAME assistant turn");
      expect(property(compact, "run_command", "parallel")).toMatchObject({ default: true });
      expect(property(compact, "read_file", "endLine").description).toContain("inclusive");
      const external = { ...full[0]!, name: "mcp__fixture__run_command" };
      expect(withConciseToolHelp(external)).toBe(external);
    } finally {
      database.close();
    }
  });

  it("exposes the same UUID shape accepted by tool validators", () => {
    const database = new AgentDatabase(":memory:");
    const definitions = [
      ...new AgentCommunicationTool(database).getDefinitions(),
      ...new SubagentTool(database).getDefinitions(),
      ...new QuickCoordinationTool(database).getDefinitions(),
      ...new ProjectToolRegistry(new ProjectRegistry()).getDefinitions(),
    ];

    const uuidParameters: Array<[string, string]> = [
      ["read_agent_conversation", "conversationId"],
      ["wait_for_agent_message", "conversationId"],
      ["wait_for_project_operation", "operationId"],
      ["stop_command", "commandId"],
      ["read_command_output", "commandId"],
    ];
    for (const [toolName, propertyName] of uuidParameters) {
      expect(property(definitions, toolName, propertyName)).toMatchObject({
        format: "uuid",
        type: "string",
      });
    }

    expect(definitions.some((tool) => tool.name === "wait_for_commands")).toBe(false);
    expect(property(definitions, "send_agent_message", "conversationIds")).toMatchObject({
      items: { format: "uuid", type: "string" },
      minItems: 1,
      maxItems: 32,
    });
    expect(property(definitions, "wait_for_subagents", "taskIds")).toMatchObject({
      items: { format: "uuid", type: "string" },
    });
    for (const [toolName, propertyName] of [["send_agent_message", "conversationIds"], ["claim_pending_messages", "pendingMessageIds"]]) {
      expect(property(definitions, toolName!, propertyName!)).toMatchObject({
        type: "array", minItems: 1, items: { format: "uuid", type: "string" },
      });
    }
    database.close();
  });

  it("exposes bounded string limits before the model calls a tool", () => {
    const database = new AgentDatabase(":memory:");
    const definitions = [
      ...new AgentCommunicationTool(database).getDefinitions(),
      ...new SubagentTool(database).getDefinitions(),
      ...new TaskListTool(database).getDefinitions(),
      ...new ProjectToolRegistry(new ProjectRegistry()).getDefinitions(),
    ];

    expect(property(definitions, "send_agent_message", "content")).toMatchObject({
      maxLength: 20_000,
    });
    expect(property(definitions, "send_agent_message", "replyInstruction")).toMatchObject({
      maxLength: 1_000,
    });
    expect(property(definitions, "spawn_subagent", "task")).toMatchObject({
      maxLength: 20_000,
    });
    expect(property(definitions, "spawn_subagent", "name")).toMatchObject({
      maxLength: 80,
    });
    const avatarIcons = property(definitions, "spawn_subagent", "icon").enum;
    if (!Array.isArray(avatarIcons) || !avatarIcons.every((value) => typeof value === "string")) {
      throw new Error("Missing spawn_subagent.icon enum.");
    }
    expect(avatarIcons).toEqual(expect.arrayContaining(["bot", "brain", "bug", "rocket"]));
    expect(property(definitions, "run_command", "command")).toMatchObject({
      maxLength: 4_000,
    });
    expect(property(definitions, "run_command", "description")).toMatchObject({ type: "string", maxLength: 200 });
    expect(definition(definitions, "run_command").parameters.required).not.toContain("description");
    expect(property(definitions, "run_command", "mode")).toMatchObject({
      default: "batch",
      enum: ["batch", "service"],
    });
    expect(property(definitions, "run_command", "timeoutMs")).toMatchObject({
      anyOf: [{ type: "integer", minimum: 1_000, maximum: 30 * 60_000 }, { type: "null" }],
    });
    expect(property(definitions, "read_command_output", "maxChars")).toMatchObject({ maximum: 32_000, default: 12_000 });
    expect(property(definitions, "read_command_output", "yieldTimeMs")).toMatchObject({ maximum: 30_000, default: 10_000 });
    expect(definition(definitions, "read_command_output").parameters.required).toEqual(["commandId"]);
    expect(property(definitions, "apply_patch", "patch")).toMatchObject({
      maxLength: 200_000,
    });
    const endLineDescription = property(definitions, "read_file", "endLine").description;
    expect(typeof endLineDescription).toBe("string");
    if (typeof endLineDescription !== "string") {
      throw new Error("Missing read_file.endLine description.");
    }
    expect(endLineDescription).toContain("400");
    expect(property(definitions, "read_file", "lineCount")).toMatchObject({
      anyOf: [{ type: "integer", minimum: 1, maximum: 400 }, { type: "null" }],
    });
    // A default here would inject lineCount even when the model chooses endLine.
    expect(property(definitions, "read_file", "lineCount")).not.toHaveProperty("default");
    expect(definition(definitions, "read_file").parameters.required).toEqual(["path"]);
    expect(endLineDescription).toContain("lineCount");

    const taskItems = property(definitions, "update_task_list", "tasks").items;
    if (!isRecord(taskItems) || !isRecord(taskItems.properties)) {
      throw new Error("Missing task item schema.");
    }
    expect(taskItems.properties.title).toMatchObject({ maxLength: 300 });
    database.close();
  });
});
