import { afterEach, describe, expect, it, vi } from "vitest";

import { activeTaskListContextMessage } from "../agent/task-list-context.js";
import { AgentDatabase } from "../storage/agent-database.js";
import {
  CLOSE_TASK_LIST_TOOL_NAME,
  TaskListTool,
  UPDATE_TASK_LIST_TOOL_NAME,
} from "./task-list-tool.js";

const databases: AgentDatabase[] = [];

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("TaskListTool", () => {
  it("supports a single explicitly requested step without filler, including pause and completion", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);
    const update = (status: string, reason?: string) => tool.execute(UPDATE_TASK_LIST_TOOL_NAME,
      JSON.stringify({ tasks: [{ title: "核对交付", status, reason }], close: status === "completed" }), conversation.id);
    expect(update("running").taskList?.tasks).toHaveLength(1);
    expect(update("blocked", "等待用户提供文件").taskList?.tasks[0]?.reason).toBe("等待用户提供文件");
    expect(update("completed")).toMatchObject({ isError: false, changed: true, taskList: null });
    expect(tool.execute(UPDATE_TASK_LIST_TOOL_NAME, '{"tasks":[]}', conversation.id).isError).toBe(true);
  });

  it("closes the finished checklist in its final update without persisting an intermediate list", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    const conversation = database.createConversation(null), tool = new TaskListTool(database);
    tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({ tasks: [
      { title: "实现", status: "running" }, { title: "验证", status: "pending" },
    ] }), conversation.id);
    const update = vi.spyOn(database, "updateTaskList"), close = vi.spyOn(database, "closeTaskList");
    const result = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({ close: true, tasks: [
      { title: "实现", status: "completed" }, { title: "验证", status: "completed" },
    ] }), conversation.id);
    expect(result).toMatchObject({ changed: true, isError: false, taskList: null });
    expect(JSON.parse(result.content)).toEqual({ ok: true, value: { status: "closed" } });
    expect(close).toHaveBeenCalledOnce(); expect(update).not.toHaveBeenCalled();
    expect(database.getTaskList(conversation.id)).toBeNull();
  });

  it("rejects finishing an incomplete checklist without losing its state", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    const conversation = database.createConversation(null), tool = new TaskListTool(database);
    const tasks = [{ title: "实现", status: "completed" }, { title: "验证", status: "running" }];
    tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({ tasks }), conversation.id);
    const before = database.getTaskList(conversation.id);
    expect(tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({ tasks, close: true }), conversation.id).isError).toBe(true);
    expect(database.getTaskList(conversation.id)).toEqual(before);
  });

  it("does not persist or report progress for an identical task list", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);
    const args = JSON.stringify({ tasks: [{ title: "等待材料", status: "blocked", reason: "尚未提供" }, { title: "验收", status: "pending" }] });
    const first = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, args, conversation.id);
    const write = vi.spyOn(database, "updateTaskList");
    const repeated = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, args, conversation.id);
    expect(repeated).toMatchObject({ changed: false, isError: false, taskList: first.taskList });
    expect(JSON.parse(repeated.content)).toMatchObject({ value: { status: "unchanged", taskCount: 2 } });
    expect(write).not.toHaveBeenCalled();
  });

  it("creates, updates and recreates a list through the same update tool", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);
    const firstTasks = JSON.stringify({
      tasks: [
        { status: "running", title: "分析" },
        { status: "pending", title: "实现" },
      ],
    });
    const secondTasks = JSON.stringify({
      tasks: [
        { status: "completed", title: "分析" },
        { status: "running", title: "实现" },
      ],
    });

    expect(tool.getDefinitions().map((definition) => definition.name))
      .toEqual([UPDATE_TASK_LIST_TOOL_NAME, CLOSE_TASK_LIST_TOOL_NAME]);
    for (const definition of tool.getDefinitions()) {
      expect(definition.description).toContain("local execution checklist");
      expect(definition.description).toContain("persistent task");
    }
    const created = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, firstTasks, conversation.id);
    expect(created.isError).toBe(false);
    expect(JSON.parse(created.content)).toEqual({
      ok: true,
      value: { status: "updated", taskCount: 2 },
    });
    expect(created.content).not.toContain("createdAt");
    expect(created.content).not.toContain("分析");
    const updated = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, secondTasks, conversation.id);
    expect(updated.isError).toBe(false);
    expect(updated.taskList?.createdAt).toBe(created.taskList?.createdAt);
    expect(updated.taskList?.tasks.map((task) => task.id))
      .toEqual(created.taskList?.tasks.map((task) => task.id));
    const taskList = database.getTaskList(conversation.id);
    if (taskList === null) throw new Error("Expected an active task list.");
    expect(taskList.status).toBe("active");
    expect(taskList.tasks.map((task) => task.status)).toEqual(["completed", "running"]);
    const other = database.createConversation(null);
    expect(database.getTaskList(other.id)).toBeNull();
    const closed = tool.execute(CLOSE_TASK_LIST_TOOL_NAME, "{}", conversation.id);
    expect(closed.isError).toBe(false);
    expect(JSON.parse(closed.content)).toEqual({ ok: true, value: { status: "closed" } });
    expect(database.getTaskList(conversation.id)).toBeNull();
    expect(tool.execute(UPDATE_TASK_LIST_TOOL_NAME, firstTasks, conversation.id).isError).toBe(false);
    expect(database.getTaskList(conversation.id)?.tasks.map((task) => task.status))
      .toEqual(["running", "pending"]);
  });

  it("requires a reason only when a task becomes blocked or failed", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);
    const created = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "running", title: "执行" },
        { status: "pending", title: "验证" },
      ],
    }), conversation.id);

    expect(created.isError).toBe(false);
    const missingReason = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "blocked", title: "执行" },
        { status: "pending", title: "验证" },
      ],
    }), conversation.id);
    expect(missingReason.isError).toBe(true);
    expect(database.getTaskList(conversation.id)).toEqual(created.taskList);

    const updated = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { reason: "等待用户批准文件修改", status: "blocked", title: "执行" },
        { status: "pending", title: "验证" },
      ],
    }), conversation.id);
    expect(updated.isError).toBe(false);
    expect(database.getTaskList(conversation.id)?.tasks[0]).toMatchObject({
      reason: "等待用户批准文件修改",
      status: "blocked",
    });
  });

  it("allows the conversation task list to show multiple running tasks", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);

    const created = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "running", title: "调查问题" },
        { status: "running", title: "补充测试" },
        { status: "pending", title: "汇总结果" },
      ],
    }), conversation.id);

    expect(created.isError).toBe(false);
    expect(database.getTaskList(conversation.id)?.tasks.map((task) => task.status))
      .toEqual(["running", "running", "pending"]);
  });

  it("keeps a late plan citation visible to the model and preserves it only on the same step", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);
    const update = (status: string, title: string, description?: string | null) => tool.execute(
      UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({ tasks: [{ title, status, description }] }), conversation.id,
    ).taskList;
    const link = "[验收条件](docs/plan.md#L12-L26)";
    const note = "核对按钮和表格布局。".repeat(72) + link;
    expect(update("pending", "实现图表", note)?.tasks[0]?.description).toBe(note);
    const running = update("running", "实现图表");
    expect(running?.tasks[0]?.description).toBe(note);
    const context = activeTaskListContextMessage(running);
    expect(context?.content).toContain(link);
    expect(context?.content).toContain("read_file");
    expect(context?.content).not.toContain(note);
    const completed = update("completed", "实现图表");
    expect(completed?.tasks[0]?.description).toBe(note);
    expect(activeTaskListContextMessage(completed)?.content).not.toContain(link);
    expect(update("running", "新工作")?.tasks[0]?.description).toBeNull();
    update("running", "新工作", link);
    expect(update("running", "新工作", null)?.tasks[0]?.description).toBeNull();
  });

  it("supports mixing concise tasks and detailed description notes, detecting description changes", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);

    const initial = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "running", title: "轻量步骤" },
        {
          description: "验收条件：\n1. 返回 200\n2. 写入数据库",
          status: "pending",
          title: "核心接口实现",
        },
      ],
    }), conversation.id);

    expect(initial.isError).toBe(false);
    expect(initial.changed).toBe(true);
    expect(database.getTaskList(conversation.id)?.tasks.map((task) => ({
      description: task.description,
      title: task.title,
    }))).toEqual([
      { description: null, title: "轻量步骤" },
      { description: "验收条件：\n1. 返回 200\n2. 写入数据库", title: "核心接口实现" },
    ]);

    const same = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "running", title: "轻量步骤" },
        {
          description: "验收条件：\n1. 返回 200\n2. 写入数据库",
          status: "pending",
          title: "核心接口实现",
        },
      ],
    }), conversation.id);
    expect(same.changed).toBe(false);

    const updatedDescription = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { status: "completed", title: "轻量步骤" },
        {
          description: "验收条件：补充单元测试",
          status: "running",
          title: "核心接口实现",
        },
      ],
    }), conversation.id);
    expect(updatedDescription.changed).toBe(true);
    expect(database.getTaskList(conversation.id)?.tasks[1]?.description).toBe("验收条件：补充单元测试");
  });

  it("places title and status before description in JSON schema and strips blank, placeholder, or title-echo notes", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const conversation = database.createConversation(null);
    const tool = new TaskListTool(database);

    const updateDef = tool.getDefinitions().find((definition) => definition.name === UPDATE_TASK_LIST_TOOL_NAME)!;
    const tasksProp = (updateDef.parameters.properties as Record<string, unknown>).tasks as {
      items: { properties: Record<string, unknown> };
    };
    const itemProps = tasksProp.items.properties;
    const propKeys = Object.keys(itemProps);
    expect(propKeys.indexOf("title")).toBeGreaterThanOrEqual(0);
    expect(propKeys.indexOf("status")).toBeGreaterThanOrEqual(0);
    expect(propKeys.indexOf("description")).toBeGreaterThan(propKeys.indexOf("title"));
    expect(propKeys.indexOf("description")).toBeGreaterThan(propKeys.indexOf("status"));
    expect(JSON.stringify(itemProps.description)).not.toContain("minLength");

    const normalizedRun = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { title: "读取配置", status: "completed", description: "" },
        { title: "检查状态", status: "running", description: "   " },
        { title: "清理缓存", status: "pending", description: "无" },
        { title: "核对参数", status: "pending", description: "none" },
        { title: "记录日志", status: "pending", description: "-" },
        { title: "检查配置", status: "pending", description: "检查配置。" },
        { title: "按方案重构模块", status: "pending", description: "验收条件：\n1. 兼容旧数据" },
      ],
    }), conversation.id);

    expect(normalizedRun.isError).toBe(false);
    expect(normalizedRun.changed).toBe(true);
    expect(database.getTaskList(conversation.id)?.tasks.map((task) => task.description)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      "验收条件：\n1. 兼容旧数据",
    ]);

    const omittedEquivalence = tool.execute(UPDATE_TASK_LIST_TOOL_NAME, JSON.stringify({
      tasks: [
        { title: "读取配置", status: "completed" },
        { title: "检查状态", status: "running" },
        { title: "清理缓存", status: "pending" },
        { title: "核对参数", status: "pending" },
        { title: "记录日志", status: "pending" },
        { title: "检查配置", status: "pending" },
        { title: "按方案重构模块", status: "pending", description: "验收条件：\n1. 兼容旧数据" },
      ],
    }), conversation.id);

    expect(omittedEquivalence.isError).toBe(false);
    expect(omittedEquivalence.changed).toBe(false);
  });
});
