import { expect, it } from "vitest";
import { resolveDeferredToolCall, summarizeActivatedToolkitTools, ToolDisclosureManager } from "./tool-disclosure-manager.js";

it("exposes less frequent tools by name, with direct execution and full definitions on demand", () => {
  const manager = new ToolDisclosureManager();
  const deferred = [
    "close_task_list", "delete_file", "get_team_work_item_status", "read_attachment", "read_skill_reference",
    "read_tool_output", "replace_in_file", "stop_command", "view_attachments", "wait_for_user_input", "web_search",
  ];
  const native = ["read_file", "run_command", "get_tool_manual", "activate_toolkit"];
  const allDefinitions = [...native, ...deferred].map(name => ({
    name, description: name, parameters: { type: "object", properties: {} },
  }));
  const options = { allDefinitions, conversationId: "lab", role: "conversation" as const, pluginDescriptors: [] };
  const first = manager.selectAdvertisedTools(options);
  const names = first.advertised.map(tool => tool.name);
  expect(names).toEqual([...native.sort(), "call_tool"]);
  const catalog = manager.buildCatalogPrompt(first);
  for (const name of deferred) {
    expect(catalog).toContain(name + " ");
    const preview = summarizeActivatedToolkitTools(allDefinitions, [], [name]);
    expect(preview).toEqual([{ name, description: name, parameters: { type: "object", properties: {} } }]);
    const call = { id: "test", name: "call_tool", arguments: JSON.stringify({ tool: name, arguments: { path: "x" } }) };
    expect(resolveDeferredToolCall(call, { advertised: first.advertised, available: allDefinitions }))
      .toEqual({ id: "test", name, arguments: '{"path":"x"}' });
  }
  const result = manager.activateToolkits({ ...options, toolkitIds: ["read_tool_output"] });
  expect(result.unknown).toEqual([]);
  expect(result.linkedSkillIds).toEqual([]);
  expect(manager.selectAdvertisedTools(options).advertised).toEqual(first.advertised);
  for (const missing of ["get_tool_manual", "activate_toolkit"]) {
    const subset = allDefinitions.filter(tool => tool.name !== missing);
    const selected = manager.selectAdvertisedTools({ ...options, allDefinitions: subset });
    expect(selected.advertised.map(tool => tool.name)).toEqual(expect.arrayContaining(deferred));
  }
  expect(manager.selectAdvertisedTools({ ...options, role: "team_lead" }).advertised.map(tool => tool.name))
    .toEqual(expect.arrayContaining(deferred));
});
