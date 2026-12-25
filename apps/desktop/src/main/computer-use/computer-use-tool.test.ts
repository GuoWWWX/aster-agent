import { describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPUTER_USE_CONFIGURATION, type ComputerUseConfiguration } from "@agent/protocol";
import { ComputerUseTool, getComputerUseExecutionPolicy } from "./computer-use-tool.js";
import type { ComputerControlPort } from "./windows-computer-controller.js";
import { toolsForAgentRole } from "../agent/agent-tool-scope.js";
const id = "11111111-1111-4111-8111-111111111111";
function fixture() {
  let configuration: ComputerUseConfiguration = { ...structuredClone(DEFAULT_COMPUTER_USE_CONFIGURATION), enabled: true, applications: [{ id, name: "编辑器", executablePath: "C:\\Editor.exe", enabled: true }] };
  const execute = vi.fn<ComputerControlPort["execute"]>().mockResolvedValue({ ok: true, value: { performed: true } });
  const releaseRun = vi.fn();
  const controller: ComputerControlPort = { supported: true, getStatus: () => { throw new Error("Unexpected device probe"); }, start: vi.fn(), stop: vi.fn(), releaseRun, execute };
  const tool = new ComputerUseTool(controller, { getConfiguration: () => configuration });
  return { tool, controller, execute, releaseRun, set: (next: Partial<ComputerUseConfiguration>) => { configuration = { ...configuration, ...next }; } };
}
describe("computer use tool", () => {
  it("rejects physical input before approval and exposes mode-specific guidance", async () => {
    const f = fixture();
    f.set({ workspaceMode: "background" });
    expect(f.tool.getDefinitions()[0]?.description).toContain("Smart background");
    const result = await f.tool.execute('{"action":"key","windowId":"123","key":"Enter"}', new AbortController().signal);
    expect(result).toMatchObject({ kind: "completed", isError: true });
    expect(result.content).toContain("BACKGROUND_INPUT_REQUIRED");
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("makes an authorized live frame a transient image only", async () => {
    const f = fixture();
    f.set({ liveWindowVision: true });
    f.controller.takeLiveFrame = vi.fn().mockResolvedValue({ windowId: "123", value: { data: "QUJDRA==", width: 300, height: 200 } });
    const message = await f.tool.liveWindowMessage(new AbortController().signal);
    expect(message?.content).toContain("300x200");
    expect(message?.content).not.toContain("QUJDRA==");
    expect(message?.attachments).toMatchObject([{ kind: "image", source: "computer", data: "QUJDRA==" }]);
  });
  it("is absent by default and excluded from coordinator/lead roles", async () => {
    const f = fixture(); f.set({ enabled: false });
    expect(f.tool.getDefinitions()).toEqual([]);
    expect(await f.tool.execute('{"action":"list"}', new AbortController().signal)).toMatchObject({ isError: true });
    expect(f.execute).not.toHaveBeenCalled();
    for (const role of ["quick_coordinator", "team_coordinator", "team_lead"] as const) expect(toolsForAgentRole(role)?.has("computer_use")).toBe(false);
    expect(toolsForAgentRole("subagent")?.has("computer_use")).toBe(true);
  });
  it.each(["click", "type", "key", "scroll", "launch", "start", "focus", "move", "drag", "paste", "wait", "act_element", "sequence"])("prepares %s without any input before approval", async (action) => {
    const f = fixture();
    const commands = { click: { windowId: "123", x: 1, y: 2 }, type: { windowId: "123", text: "a" }, key: { windowId: "123", key: "Tab" }, scroll: { windowId: "123", delta: -1 }, launch: { applicationId: id }, start: {},
      focus: { windowId: "123" }, move: { windowId: "123", x: 1, y: 2 }, drag: { windowId: "123", path: [{ x: 1, y: 2 }, { x: 3, y: 4 }] },
      paste: { windowId: "123", text: "中文" },
      wait: { windowId: "123", durationMs: 200 },
      act_element: { windowId: "123", elementId: "e1", operation: "invoke" },
      sequence: { windowId: "123", steps: [{ action: "key", key: "Enter" }] } };
    const command = { action, ...commands[action as keyof typeof commands] };
    const prepared = await f.tool.execute(JSON.stringify(command), new AbortController().signal);
    expect(f.execute).not.toHaveBeenCalled();
    expect(prepared.kind).toBe("approved_action");
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    expect(prepared.action.permissionTool).toBe("computer_use");
    await prepared.action.execute(); expect(f.execute).toHaveBeenCalledOnce();
  });
  it("documents placement and the user-owned connection only for virtual displays", () => {
    const f = fixture();
    f.set({ workspaceMode: "virtual_display" });
    const description = f.tool.getDefinitions()[0]!.description;
    expect(description).toContain("isOnAiDisplay");
    expect(description).toContain("open_application");
    expect(description).toContain("applicationName");
    expect(description).toContain("requests authorization in chat");
    expect(description).not.toContain("run_command");
  });
  it("passes a name query to list without turning it into a command or grant", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    const context = { conversationId: id };
    await f.tool.execute('{"action":"list","query":"QQ"}', signal, context);
    expect(f.execute).toHaveBeenCalledExactlyOnceWith({ action: "list", query: "QQ" }, signal, context);
  });

  it("offers startup and reuses run_command for opening software", async () => {
    const f = fixture(); const description = f.tool.getDefinitions()[0]!.description;
    expect(description).toContain("run_command"); expect(description).not.toContain("only be started by the user");
    for (const action of ["status", "stop"]) expect(await f.tool.execute(JSON.stringify({ action }), new AbortController().signal)).toMatchObject({ kind: "completed", isError: false });
    expect(f.execute).toHaveBeenCalledTimes(2);
  });
  it("rechecks revocation and cancellation after waiting for approval", async () => {
    const f = fixture(); const abort = new AbortController();
    const prepared = await f.tool.execute('{"action":"type","windowId":"123","text":"hello"}', abort.signal);
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    f.set({ enabled: false }); expect(await prepared.action.execute()).toMatchObject({ isError: true }); expect(f.execute).not.toHaveBeenCalled();
    abort.abort(); await expect(prepared.action.execute()).rejects.toThrow(); expect(f.execute).not.toHaveBeenCalled();
  });
  it("returns bounded actionable denial and model vision screenshot without inline base64 text", async () => {
    const f = fixture(); f.execute.mockResolvedValueOnce({ ok: false, code: "APPLICATION_NOT_ALLOWED" });
    const denied = await f.tool.execute('{"action":"observe","windowId":"123"}', new AbortController().signal);
    expect(denied).toMatchObject({ isError: true }); expect(JSON.parse(denied.content)).toMatchObject({ code: "APPLICATION_NOT_ALLOWED" });
    f.execute.mockResolvedValueOnce({ ok: true, value: { data: "aGVsbG8=", width: 100, height: 200 } });
    const screenshot = await f.tool.execute('{"action":"screenshot","windowId":"123"}', new AbortController().signal);
    expect(screenshot).toMatchObject({ isError: false, modelAttachments: [expect.objectContaining({ source: "computer", data: "aGVsbG8=" })] });
    expect(screenshot.content).not.toContain("aGVsbG8=");
  });
  it("does not fall back to shell execution or retry a failed side effect", async () => {
    const f = fixture(); f.execute.mockResolvedValue({ ok: false, code: "INPUT_BLOCKED" });
    const prepared = await f.tool.execute('{"action":"click","windowId":"123","x":1,"y":2}', new AbortController().signal);
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    expect(await prepared.action.execute()).toMatchObject({ isError: true }); expect(f.execute).toHaveBeenCalledOnce();
    await expect(f.tool.execute('{"action":"shell","command":"whoami"}', new AbortController().signal)).rejects.toThrow();
  });
  it("validates the whole sequence before approval and preserves partial failure progress", async () => {
    const f = fixture();
    await expect(f.tool.execute(JSON.stringify({ action: "sequence", windowId: "123", steps: [
      { action: "click", x: 1, y: 2 }, { action: "key", key: "not-a-key" },
    ] }), new AbortController().signal)).rejects.toThrow();
    expect(f.execute).not.toHaveBeenCalled();
    f.execute.mockResolvedValue({ ok: false, code: "WINDOW_OCCLUDED", completedSteps: 1, failedStep: 2 });
    const prepared = await f.tool.execute(JSON.stringify({ action: "sequence", windowId: "123", steps: [
      { action: "move", x: 1, y: 2 }, { action: "scroll", delta: 1, axis: "horizontal" },
    ] }), new AbortController().signal);
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    expect(JSON.parse((await prepared.action.execute()).content)).toMatchObject({ ok: false, code: "WINDOW_OCCLUDED", completedSteps: 1, failedStep: 2 });
    expect(f.execute).toHaveBeenCalledOnce();
  });
  it("routes screen capture and annotation actions through controller gating instead of bypassing start", async () => {
    const f = fixture();
    const signal = new AbortController().signal;

    f.execute.mockResolvedValueOnce({ ok: false, code: "COMPUTER_START_REQUIRED" });
    const blockedAnnotate = await f.tool.execute(JSON.stringify({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 100, y: 120 }],
    }), signal);
    expect(blockedAnnotate).toMatchObject({ kind: "completed", isError: true });
    expect(JSON.parse(blockedAnnotate.content)).toMatchObject({ ok: false, code: "COMPUTER_START_REQUIRED" });

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: {
        displays: [{ displayIndex: 0, displayId: "1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }],
        annotations: { visible: false, count: 0, displayIndex: null },
      },
    });
    const displaysResult = await f.tool.execute('{"action":"displays"}', signal);
    expect(displaysResult).toMatchObject({ kind: "completed", isError: false });

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: { data: "c2NyZWVu", width: 1920, height: 1080, displayIndex: 0, displayId: "1", scaleFactor: 1, includeAnnotations: false },
    });
    const captureResult = await f.tool.execute('{"action":"capture_screen","displayIndex":0}', signal);
    expect(captureResult).toMatchObject({
      kind: "completed",
      isError: false,
      modelAttachments: [expect.objectContaining({ source: "computer", data: "c2NyZWVu" })],
    });
    expect(captureResult.kind === "completed" && captureResult.content).not.toContain("c2NyZWVu");

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: { visible: true, count: 1, displayIndex: 0, width: 1920, height: 1080, nextStepNumber: 2, assignedStepNumbers: [1] },
    });
    const annotateResult = await f.tool.execute(JSON.stringify({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 100, y: 120, targetX: 250, targetY: 280, color: "red" }],
    }), signal);
    expect(annotateResult).toMatchObject({ kind: "completed", isError: false });
    expect(JSON.parse(annotateResult.content)).toMatchObject({
      ok: true,
      value: { visible: true, count: 1, nextStepNumber: 2, assignedStepNumbers: [1] },
    });

    f.tool.releaseRun(signal);
    expect(f.releaseRun).toHaveBeenCalledOnce();

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: { supported: true, running: true, elevated: false, annotations: { visible: true, count: 1, displayIndex: 0 } },
    });
    const statusResult = await f.tool.execute('{"action":"status"}', signal);
    expect(JSON.parse(statusResult.content)).toMatchObject({
      ok: true,
      value: { running: true, annotations: { visible: true, count: 1, displayIndex: 0 } },
    });

    f.execute.mockResolvedValueOnce({ ok: true, value: { cleared: 1, visible: false } });
    const clearResult = await f.tool.execute('{"action":"clear_annotations"}', signal);
    expect(clearResult).toMatchObject({ kind: "completed", isError: false });
    expect(JSON.parse(clearResult.content)).toMatchObject({ ok: true, value: { cleared: 1, visible: false } });
  });
  it("forwards execution context to the controller for both direct and approved actions", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    const context = { conversationId: "33333333-3333-4333-8333-333333333333", runId: "44444444-4444-4444-8444-444444444444" };
    await f.tool.execute('{"action":"observe","windowId":"123"}', signal, context);
    expect(f.execute).toHaveBeenLastCalledWith({ action: "observe", windowId: "123" }, signal, context);
    const prepared = await f.tool.execute('{"action":"click","windowId":"123","x":10,"y":20}', signal, context);
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    await prepared.action.execute();
    expect(f.execute).toHaveBeenLastCalledWith({ action: "click", windowId: "123", x: 10, y: 20, button: "left", count: 1 }, signal, context);

    await f.tool.execute('{"action":"observe","windowId":"123","interactiveOnly":true,"query":"保存","maxElements":80}', signal, context);
    expect(f.execute).toHaveBeenLastCalledWith({ action: "observe", windowId: "123", interactiveOnly: true, query: "保存", maxElements: 80 }, signal, context);

    for (const code of ["ELEMENT_NOT_FOUND", "ELEMENT_STALE", "ELEMENT_PATTERN_UNSUPPORTED"] as const) {
      f.execute.mockResolvedValueOnce({ ok: false, code });
      const actPrepared = await f.tool.execute('{"action":"act_element","windowId":"123","elementId":"e1"}', signal, context);
      if (actPrepared.kind !== "approved_action") throw new Error("Expected approval");
      const failed = await actPrepared.action.execute();
      expect(failed).toMatchObject({ isError: true });
      const parsed = JSON.parse(failed.content) as { code: string; error: string };
      expect(parsed.code).toBe(code);
      expect(parsed.error.length).toBeGreaterThan(5);
    }
  });

  it("forwards optional cursorId and exposes parallel policy only for window-targeted commands", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    const context = { conversationId: "33333333-3333-4333-8333-333333333333" };

    await f.tool.execute('{"action":"observe","windowId":"123","cursorId":"pane-a"}', signal, context);
    expect(f.execute).toHaveBeenLastCalledWith({ action: "observe", windowId: "123", cursorId: "pane-a" }, signal, context);

    const prepared = await f.tool.execute('{"action":"click","windowId":"123","x":5,"y":6,"cursorId":"pane-b"}', signal, context);
    if (prepared.kind !== "approved_action") throw new Error("Expected approval");
    await prepared.action.execute();
    expect(f.execute).toHaveBeenLastCalledWith({ action: "click", windowId: "123", x: 5, y: 6, button: "left", count: 1, cursorId: "pane-b" }, signal, context);

    for (const action of ["observe", "screenshot", "act_element", "click", "wait", "sequence"]) {
      expect(getComputerUseExecutionPolicy(JSON.stringify({ action, windowId: "123" }))).toEqual({ kind: "parallel", group: "command" });
    }
    for (const action of ["status", "start", "stop", "list", "launch", "displays", "capture_screen", "annotate_screen", "clear_annotations"]) {
      expect(getComputerUseExecutionPolicy(JSON.stringify({ action }))).toEqual({ kind: "serial" });
    }

    const def = f.tool.getDefinitions()[0];
    expect(def?.parameters).toBeDefined();
    const toolProps = (def?.parameters as { properties?: Record<string, unknown> }).properties ?? {};
    expect(Object.keys(toolProps)).not.toContain("animate");
    expect(Object.keys(toolProps)).toContain("removeIds");

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: { visible: true, count: 2, displayIndex: 0, width: 1920, height: 1080, nextStepNumber: 1, assignedStepNumbers: [] },
    });
    const styledAnnotate = await f.tool.execute(JSON.stringify({
      action: "annotate_screen",
      cursorId: "pen-1",
      animate: false,
      annotations: [
        { type: "arrow", fromX: 20, fromY: 30, toX: 180, toY: 120, color: "cobalt" },
        { type: "rect", x: 180, y: 120, width: 120, height: 60, color: "rgb(16, 185, 129)", fillColor: "rgba(16, 185, 129, 0.2)" },
      ],
    }), signal, context);
    expect(styledAnnotate).toMatchObject({ kind: "completed", isError: false });
    expect(f.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "annotate_screen",
        cursorId: "pen-1",
        animate: true,
      }),
      signal,
      context,
    );

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: { visible: true, count: 1, displayIndex: 0, width: 1920, height: 1080, nextStepNumber: 2, assignedStepNumbers: [1], items: [{ id: "m1", type: "step", stepNumber: 1, color: "#E04E39" }], removedIds: ["m2"] },
    });
    const updateAnnotate = await f.tool.execute(JSON.stringify({
      action: "annotate_screen",
      mode: "update",
      removeIds: ["m2"],
      annotations: [{ id: "m1", type: "step", x: 40, y: 50 }],
    }), signal, context);
    expect(updateAnnotate).toMatchObject({ kind: "completed", isError: false });
    expect(f.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "annotate_screen",
        mode: "update",
        removeIds: ["m2"],
        animate: true,
      }),
      signal,
      context,
    );
  });

  it("extracts screenshotAfter attachment without leaking base64 and preserves window bounds/state", async () => {
    const f = fixture();
    const signal = new AbortController().signal;

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: {
        x: 120,
        y: 80,
        width: 800,
        height: 600,
        state: "normal",
        data: "aGVsbG8=",
      },
    });
    const standaloneShot = await f.tool.execute('{"action":"screenshot","windowId":"123"}', signal);
    expect(standaloneShot).toMatchObject({
      kind: "completed",
      isError: false,
      modelAttachments: [expect.objectContaining({ source: "computer", data: "aGVsbG8=" })],
    });
    expect(JSON.parse(standaloneShot.content)).toMatchObject({
      ok: true,
      value: {
        windowId: "123",
        x: 120,
        y: 80,
        width: 800,
        height: 600,
        state: "normal",
        mimeType: "image/png",
        coordinateSpace: "window_physical_pixels",
      },
    });

    f.execute.mockResolvedValueOnce({
      ok: true,
      value: {
        performed: true,
        completedSteps: 2,
        windowBounds: { x: 120, y: 40, width: 800, height: 600 },
        windowState: "normal",
        screenshot: {
          x: 120,
          y: 40,
          width: 800,
          height: 600,
          state: "normal",
          data: "c2VxU2hvdA==",
        },
      },
    });
    const preparedSeq = await f.tool.execute(JSON.stringify({
      action: "sequence",
      windowId: "123",
      screenshotAfter: true,
      steps: [
        { action: "drag", path: [{ x: 200, y: 18 }, { x: 200, y: -140 }], durationMs: 350 },
        { action: "wait", durationMs: 120 },
      ],
    }), signal);
    expect(preparedSeq.kind).toBe("approved_action");
    if (preparedSeq.kind !== "approved_action") throw new Error("Expected approval");
    const completedSeq = await preparedSeq.action.execute();
    expect(completedSeq).toMatchObject({
      kind: "completed",
      isError: false,
      modelAttachments: [expect.objectContaining({ source: "computer", data: "c2VxU2hvdA==" })],
    });
    expect(completedSeq.kind === "completed" && completedSeq.content).not.toContain("c2VxU2hvdA==");
    expect(JSON.parse(completedSeq.content)).toMatchObject({
      ok: true,
      value: {
        performed: true,
        completedSteps: 2,
        windowBounds: { x: 120, y: 40, width: 800, height: 600 },
        windowState: "normal",
        screenshot: {
          windowId: "123",
          x: 120,
          y: 40,
          width: 800,
          height: 600,
          state: "normal",
          mimeType: "image/png",
          coordinateSpace: "window_physical_pixels",
        },
      },
    });
  });
});
