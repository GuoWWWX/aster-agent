import { describe, expect, it } from "vitest";
import {
  computerAccessRequestSchema,
  computerApplicationIconsSchema,
  computerUseArgumentsSchema,
  computerUseConfigurationSchema,
  computerUseStatusSchema,
  DEFAULT_COMPUTER_USE_CONFIGURATION,
  listComputerAccessRequestsInputSchema,
  mergeComputerApplicationGrants,
  respondComputerAccessRequestInputSchema,
  saveComputerUseConfigurationArgumentsSchema,
} from "./computer-use.js";
import { conversationRunEventSchema } from "../conversation/index.js";
const application = { id: "11111111-1111-4111-8111-111111111111", name: "记事本", executablePath: "C:\\Windows\\notepad.exe", enabled: true };
describe("computer use boundary", () => {
  it("keeps old workspaces shared and reserves background mode selection for settings", () => {
    const old = { version: 1, enabled: true, administrator: false, applications: [] };
    expect(computerUseConfigurationSchema.parse(old).workspaceMode).toBe("shared");
    expect(computerUseConfigurationSchema.parse({ ...old, workspaceMode: "background" }).workspaceMode).toBe("background");
    expect(computerUseArgumentsSchema.safeParse({ action: "start", workspaceMode: "shared" }).success).toBe(false);
  });
  it("defaults to no access and rejects duplicate grants", () => {
    expect(computerUseConfigurationSchema.parse(DEFAULT_COMPUTER_USE_CONFIGURATION)).toMatchObject({ enabled: false, administrator: false, applications: [] });
    expect(computerUseConfigurationSchema.safeParse({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, applications: [application, { ...application, executablePath: application.executablePath.toUpperCase() }] }).success).toBe(false);
  });
  it("reads existing configurations as per-software authorization and validates blacklist and local icons", () => {
    expect(computerUseConfigurationSchema.parse({ version: 1, enabled: true, administrator: false, applications: [] }))
      .toMatchObject({ accessMode: "ask", blockedApplications: [], liveWindowVision: false, liveWindowFps: 2 });
    expect(computerUseConfigurationSchema.safeParse({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, liveWindowFps: 60 }).success).toBe(false);
    expect(computerUseConfigurationSchema.safeParse({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, blockedApplications: [application, application] }).success).toBe(false);
    expect(computerUseConfigurationSchema.safeParse({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, accessMode: "unrestricted" }).success).toBe(false);
    expect(computerApplicationIconsSchema.safeParse({ [application.id]: "https://example.test/icon.png" }).success).toBe(false);
    expect(computerApplicationIconsSchema.parse({ [application.id]: "data:image/png;base64,aGVsbG8=" })).toHaveProperty(application.id);
    expect(saveComputerUseConfigurationArgumentsSchema.safeParse([DEFAULT_COMPUTER_USE_CONFIGURATION]).success).toBe(true);
    expect(saveComputerUseConfigurationArgumentsSchema.safeParse([{ configuration: DEFAULT_COMPUTER_USE_CONFIGURATION, baselineApplications: [application] }]).success).toBe(true);
  });
  it("merges host approvals atomically while preserving explicit removal, disabling and server revocation", () => {
    expect(mergeComputerApplicationGrants([], [], [application])).toEqual([application]);
    expect(mergeComputerApplicationGrants([application], [], [application])).toEqual([]);
    expect(mergeComputerApplicationGrants([application], [{ ...application, enabled: false }], [application])).toEqual([{ ...application, enabled: false }]);
    expect(mergeComputerApplicationGrants([{ ...application, enabled: false }], [{ ...application, enabled: false }], [application])).toEqual([application]);
    expect(mergeComputerApplicationGrants([application], [application], [])).toEqual([]);
    expect(mergeComputerApplicationGrants([], [{ ...application, id: "22222222-2222-4222-8222-222222222222" }], [application])).toHaveLength(1);
  });
  it.each(["notepad.exe", "\\\\server\\share\\app.exe", "C:\\Windows\\script.ps1", "C:\\Windows\\a.exe\n"]) ("rejects unsafe application paths: %s", (executablePath) => {
    expect(computerUseConfigurationSchema.safeParse({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, applications: [{ ...application, executablePath }] }).success).toBe(false);
  });
  it("validates action-specific arguments and rejects arbitrary execution/elevation", () => {
    expect(computerUseArgumentsSchema.parse({ action: "click", windowId: "123", x: 2, y: 4 })).toMatchObject({ button: "left" });
    for (const input of [{ action: "click", windowId: "123" }, { action: "type", windowId: "123", text: "a", administrator: true },
      { action: "launch", applicationId: application.id, args: ["-Command", "whoami"] }, { action: "key", windowId: "123", key: "Enter", modifiers: ["meta"] },
      { action: "screenshot", windowId: "0x100" }, { action: "identify", windowId: "123" }, { action: "shell", command: "whoami" }]) expect(computerUseArgumentsSchema.safeParse(input).success).toBe(false);
  });
  it("accepts agent lifecycle without configuration or command overrides", () => {
    for (const action of ["status", "start", "stop"]) expect(computerUseArgumentsSchema.parse({ action })).toEqual({ action });
    for (const input of [{ action: "start", administrator: true }, { action: "start", accessMode: "all" },
      { action: "start", command: "calc.exe" }, { action: "stop", force: true }]) expect(computerUseArgumentsSchema.safeParse(input).success).toBe(false);
  });
  it("supports pointer-position scrolling, both axes, dragging, paste and ordered shortcuts", () => {
    expect(computerUseArgumentsSchema.parse({ action: "scroll", windowId: "123", delta: -2 })).toEqual({ action: "scroll", windowId: "123", delta: -2, axis: "vertical" });
    expect(computerUseArgumentsSchema.parse({ action: "scroll", windowId: "123", x: 40, y: 80, axis: "horizontal", delta: 3 })).toMatchObject({ x: 40, y: 80, axis: "horizontal" });
    const steps = [
      { action: "focus" }, { action: "move", x: 30, y: 40 },
      { action: "drag", path: [{ x: 10, y: 20 }, { x: 90, y: 80 }] },
      { action: "click", x: 20, y: 40, button: "middle", count: 2 },
      { action: "key", key: "A", modifiers: ["control"] }, { action: "paste", text: "中文\nText" },
      { action: "key", key: "F12", modifiers: ["control", "shift", "alt", "win"] }, { action: "key", key: "9" },
    ];
    expect(computerUseArgumentsSchema.parse({ action: "sequence", windowId: "123", steps })).toMatchObject({ steps });
    for (const step of steps) expect(computerUseArgumentsSchema.safeParse({ ...step, windowId: "123" }).success).toBe(true);
    expect(computerUseArgumentsSchema.parse({ action: "drag", windowId: "123", path: [{ x: 10, y: 20 }, { x: 40, y: 80 }, { x: 90, y: 20 }], smooth: true })).toMatchObject({ smooth: true });
    expect(computerUseArgumentsSchema.parse({ action: "displays" })).toEqual({ action: "displays" });
    expect(computerUseArgumentsSchema.parse({ action: "capture_screen" })).toEqual({ action: "capture_screen", includeAnnotations: false });
    expect(computerUseArgumentsSchema.parse({ action: "capture_screen", displayIndex: 1 })).toEqual({ action: "capture_screen", displayIndex: 1, includeAnnotations: false });
    expect(computerUseArgumentsSchema.parse({ action: "clear_annotations" })).toEqual({ action: "clear_annotations" });
    expect(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", number: 1, x: 100, y: 120, targetX: 240, targetY: 260, color: "red" }],
    })).toMatchObject({ action: "annotate_screen", displayIndex: 0, mode: "replace", showHint: true });
    expect(computerUseArgumentsSchema.parse({
      action: "observe",
      windowId: "123",
      interactiveOnly: true,
      query: "提交",
      maxElements: 120,
    })).toEqual({
      action: "observe",
      windowId: "123",
      interactiveOnly: true,
      query: "提交",
      maxElements: 120,
    });
    expect(computerUseArgumentsSchema.parse({
      action: "act_element",
      windowId: "123",
      elementId: "e1",
      operation: "set_value",
      value: "hello",
    })).toMatchObject({
      action: "act_element",
      windowId: "123",
      elementId: "e1",
      operation: "set_value",
      value: "hello",
      fallbackToClick: true,
    });
    expect(computerUseArgumentsSchema.parse({
      action: "sequence",
      windowId: "123",
      steps: [
        { action: "act_element", elementId: "e2", operation: "invoke" },
        { action: "act_element", elementId: "e3", operation: "scroll", axis: "vertical", delta: -2 },
      ],
    })).toMatchObject({
      action: "sequence",
      steps: [
        expect.objectContaining({ action: "act_element", elementId: "e2", operation: "invoke" }),
        expect.objectContaining({ action: "act_element", elementId: "e3", operation: "scroll", delta: -2 }),
      ],
    });
  });
  it("rejects incomplete positions, unbounded input and nested or cross-window sequences", () => {
    for (const input of [
      { action: "scroll", x: 3, delta: 1 }, { action: "scroll", delta: 0 },
      { action: "act_element", elementId: "btn1" },
      { action: "act_element", elementId: "e1", operation: "set_value" },
      { action: "act_element", elementId: "e1", operation: "scroll" },
      { action: "act_element", elementId: "e1", operation: "scroll", delta: 0 },
      { action: "drag", path: [{ x: 1, y: 2 }] }, { action: "drag", path: [{ x: 1, y: 2 }, { x: 2, y: 3 }], durationMs: 6000 },
      { action: "key", key: "A", modifiers: ["control", "control"] }, { action: "key", key: "not-a-key" },
      { action: "sequence", steps: [] }, { action: "sequence", steps: [{ action: "start" }] },
      { action: "sequence", steps: [{ action: "key", key: "Enter", windowId: "456" }] },
      { action: "sequence", steps: Array.from({ length: 31 }, () => ({ action: "focus" })) },
      { action: "sequence", steps: Array.from({ length: 3 }, () => ({ action: "drag", path: [{ x: 0, y: 0 }, { x: 1, y: 1 }], durationMs: 5000 })) },
    ]) expect(computerUseArgumentsSchema.safeParse({ ...input, windowId: "123" }).success).toBe(false);
  });
  it("validates inline computer software access requests and run events", () => {
    const request = computerAccessRequestSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      conversationId: "44444444-4444-4444-8444-444444444444",
      displayConversationId: "55555555-5555-4555-8555-555555555555",
      sourceTitle: "画图",
      runId: "66666666-6666-4666-8666-666666666666",
      application,
      iconDataUrl: "data:image/png;base64,aGVsbG8=",
      status: "pending",
      decision: null,
      createdAt: "2026-12-07T03:00:00.000Z",
    });
    expect(request.application.name).toBe("记事本");
    expect(listComputerAccessRequestsInputSchema.parse({ conversationId: request.displayConversationId })).toEqual({ conversationId: request.displayConversationId });
    expect(respondComputerAccessRequestInputSchema.parse({ requestId: request.id, decision: "session" })).toEqual({ requestId: request.id, decision: "session" });
    expect(respondComputerAccessRequestInputSchema.safeParse({ requestId: request.id, decision: "always" }).success).toBe(false);
    expect(respondComputerAccessRequestInputSchema.safeParse({ requestId: request.id, decision: "permanent", extra: true }).success).toBe(false);
    expect(conversationRunEventSchema.parse({
      type: "computer_access.updated",
      conversationId: request.displayConversationId,
      request,
      reason: "created",
    })).toMatchObject({ type: "computer_access.updated", reason: "created" });
  });

  it("validates optional cursorId on window-targeted actions and activeCursors in status", () => {
    for (const payload of [
      { action: "observe", windowId: "123", cursorId: "left" },
      { action: "screenshot", windowId: "123", cursorId: "光标2" },
      { action: "act_element", windowId: "123", elementId: "e1", cursorId: "c1" },
      { action: "click", windowId: "123", x: 10, y: 20, cursorId: "right" },
      { action: "sequence", windowId: "123", cursorId: "note", steps: [{ action: "key", key: "Enter" }] },
    ]) {
      expect(computerUseArgumentsSchema.parse(payload)).toMatchObject(payload);
    }

    for (const invalid of [
      { action: "observe", windowId: "123", cursorId: "   " },
      { action: "screenshot", windowId: "123", cursorId: "line1\nline2" },
      { action: "click", windowId: "123", x: 1, y: 2, cursorId: "x".repeat(41) },
      { action: "start", cursorId: "c1" },
      { action: "stop", cursorId: "c1" },
    ]) {
      expect(computerUseArgumentsSchema.safeParse(invalid).success).toBe(false);
    }

    expect(computerUseStatusSchema.parse({
      supported: true,
      running: true,
      elevated: false,
      activeCursors: [
        {
          cursorId: "conv:abc:primary",
          ownerId: "conv:abc",
          label: "工作区对话",
          style: "emerald_chevron",
          color: "#059669",
          windowId: "123",
        },
      ],
    }).activeCursors).toHaveLength(1);
    expect(computerUseStatusSchema.safeParse({
      supported: true,
      running: true,
      elevated: false,
      activeCursors: [
        {
          cursorId: "default",
          ownerId: "default",
          label: "Aster AI",
          style: "unknown_style",
          color: "#2563EB",
        },
      ],
    }).success).toBe(false);
  });

  it("accepts cursorId, animate, technical palette presets, hex, and RGB/RGBA colors on annotate_screen", () => {
    const parsed = computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      cursorId: "draw-1",
      animate: false,
      annotations: [
        { type: "arrow", fromX: 10, fromY: 20, toX: 160, toY: 90, color: "cobalt" },
        { type: "rect", x: 30, y: 40, width: 120, height: 60, color: "rgb(16, 185, 129)", fillColor: "rgba(16, 185, 129, 0.25)" },
        { type: "circle", cx: 200, cy: 200, r: 40, color: "#0EA5E9" },
      ],
    });
    expect(parsed).toMatchObject({
      action: "annotate_screen",
      cursorId: "draw-1",
      animate: false,
    });
    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      cursorId: "bad\nid",
      annotations: [{ type: "step", x: 10, y: 10 }],
    }).success).toBe(false);
  });

  it("validates annotate_screen incremental update mode, removeIds, and duplicate ids", () => {
    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "update",
      removeIds: ["m1"],
      annotations: [{ id: "m2", type: "arrow", fromX: 10, fromY: 10, toX: 80, toY: 80 }],
    }).success).toBe(true);

    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "update",
      removeIds: ["m1"],
    }).success).toBe(true);

    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "update",
    }).success).toBe(false);

    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "replace",
    }).success).toBe(false);

    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "append",
      removeIds: ["m1"],
      annotations: [{ type: "circle", cx: 10, cy: 10, r: 20 }],
    }).success).toBe(false);

    expect(computerUseArgumentsSchema.safeParse({
      action: "annotate_screen",
      mode: "update",
      annotations: [
        { id: "dup", type: "circle", cx: 10, cy: 10, r: 20 },
        { id: "dup", type: "rect", x: 20, y: 20, width: 30, height: 40 },
      ],
    }).success).toBe(false);
  });

  it("supports cross-bounds window drag waypoints, wait steps, and optional screenshotAfter", () => {
    expect(computerUseArgumentsSchema.parse({
      action: "drag",
      windowId: "123",
      path: [{ x: 950, y: 34 }, { x: 950, y: 10 }, { x: 950, y: -175 }, { x: -120, y: -390 }],
      durationMs: 700,
      screenshotAfter: true,
    })).toMatchObject({
      action: "drag",
      screenshotAfter: true,
      path: [{ x: 950, y: 34 }, { x: 950, y: 10 }, { x: 950, y: -175 }, { x: -120, y: -390 }],
    });

    expect(computerUseArgumentsSchema.parse({
      action: "sequence",
      windowId: "123",
      screenshotAfter: true,
      steps: [
        { action: "key", key: "Space", modifiers: ["alt"] },
        { action: "wait", durationMs: 120 },
        { action: "drag", path: [{ x: 200, y: 18 }, { x: 200, y: -140 }], durationMs: 400 },
        { action: "wait", durationMs: 250 },
      ],
    })).toMatchObject({
      action: "sequence",
      screenshotAfter: true,
    });

    expect(computerUseArgumentsSchema.parse({
      action: "wait",
      windowId: "123",
      durationMs: 50,
      screenshotAfter: false,
    })).toMatchObject({
      action: "wait",
      durationMs: 50,
      screenshotAfter: false,
    });

    for (const single of [
      { action: "click", windowId: "123", x: 5, y: 8, screenshotAfter: true },
      { action: "type", windowId: "123", text: "abc", screenshotAfter: true },
      { action: "act_element", windowId: "123", elementId: "e1", screenshotAfter: true },
    ]) {
      expect(computerUseArgumentsSchema.safeParse(single).success).toBe(true);
    }

    for (const invalid of [
      { action: "drag", windowId: "123", path: [{ x: -1, y: 10 }, { x: 10, y: 10 }] },
      { action: "drag", windowId: "123", path: [{ x: 10, y: -5 }, { x: 10, y: 10 }] },
      { action: "sequence", windowId: "123", steps: [{ action: "drag", path: [{ x: 0, y: -2 }, { x: 10, y: -20 }] }] },
      { action: "wait", windowId: "123", durationMs: 49 },
      { action: "wait", windowId: "123", durationMs: 5001 },
      {
        action: "sequence",
        windowId: "123",
        steps: [
          { action: "wait", durationMs: 5000 },
          { action: "wait", durationMs: 5000 },
          { action: "wait", durationMs: 50 },
        ],
      },
      { action: "sequence", windowId: "123", steps: [{ action: "wait", durationMs: 100, screenshotAfter: true }] },
      { action: "start", screenshotAfter: true },
      { action: "list", screenshotAfter: true },
    ]) {
      expect(computerUseArgumentsSchema.safeParse(invalid).success).toBe(false);
    }
  });
});
