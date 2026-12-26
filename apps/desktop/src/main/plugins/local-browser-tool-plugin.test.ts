import { agentErrorSchema, DEFAULT_LOCAL_BROWSER_CDP_CONFIG, LOCAL_BROWSER_CDP_PLUGIN_ID, LOCAL_BROWSER_CDP_SKILL_ID, type LocalBrowserCdpPluginConfig } from "@agent/protocol";
import { describe, expect, it, vi } from "vitest";
import {
  ExternalBrowserError,
  type ExternalBrowserController,
} from "../windows/external-browser/external-browser-controller.js";
import type { ToolHandlerExecutionContext } from "../tools/tool-handler-registry.js";
import { createLocalBrowserToolPlugin, getLocalBrowserToolExecutionPolicy } from "./local-browser-tool-plugin.js";

function createPluginFixture(options?: {
  available?: boolean;
  config?: Partial<LocalBrowserCdpPluginConfig>;
}) {
  let available = options?.available ?? true;
  let config: LocalBrowserCdpPluginConfig = {
    ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
    ...options?.config,
  };
  const openMock = vi.fn<ExternalBrowserController["open"]>(() => Promise.resolve({
    browserId: "ext:TAB1",
    browserName: "Microsoft Edge",
    surface: "external_cdp",
    targetId: "TAB1",
    title: "Portal",
    url: "https://portal.example.com/",
  }));
  const disconnectMock = vi.fn<ExternalBrowserController["disconnect"]>();
  const controller = {
    click: vi.fn<ExternalBrowserController["click"]>(() => Promise.resolve()),
    closeTab: vi.fn<ExternalBrowserController["closeTab"]>(() => Promise.resolve()),
    disconnect: disconnectMock,
    drag: vi.fn<ExternalBrowserController["drag"]>(() => Promise.resolve()),
    fill: vi.fn<ExternalBrowserController["fill"]>(() => Promise.resolve()),
    getStatus: vi.fn<ExternalBrowserController["getStatus"]>(() => ({
      browserName: "Microsoft Edge",
      connected: false,
      connectionMode: config.connectionMode,
      ignoreCertificateErrors: config.ignoreCertificateErrors,
      installedBrowsers: [{ id: "edge", name: "Microsoft Edge", executablePath: "C:\\Edge\\msedge.exe" }],
      keepOpenOnFinish: config.keepOpenOnFinish,
      surface: "external_cdp",
    })),
    historyStep: vi.fn<ExternalBrowserController["historyStep"]>(() => Promise.resolve({ moved: true, url: "https://example.com/" })),
    listTabs: vi.fn<ExternalBrowserController["listTabs"]>(() => Promise.resolve({
      browserName: "Microsoft Edge",
      connected: true,
      tabs: [{
        browserId: "ext:TAB1",
        browserName: "Microsoft Edge",
        surface: "external_cdp",
        targetId: "TAB1",
        title: "Portal",
        url: "https://portal.example.com/",
      }],
    })),
    mouseButton: vi.fn<ExternalBrowserController["mouseButton"]>(() => Promise.resolve()),
    move: vi.fn<ExternalBrowserController["move"]>(() => Promise.resolve()),
    navigate: vi.fn<ExternalBrowserController["navigate"]>(() => Promise.resolve({ title: "Next", url: "https://next.example.com/" })),
    observe: vi.fn<ExternalBrowserController["observe"]>(() => Promise.resolve({
      browserName: "Microsoft Edge",
      observation: {
        elements: [],
        text: "Portal body",
        textTruncated: false,
        title: "Portal",
        url: "https://portal.example.com/",
        viewport: { height: 720, width: 1280 },
      },
      snapshot: { data: "iVBORw0KGgo=", height: 720, mimeType: "image/jpeg", width: 1280 },
    })),
    open: openMock,
    pressKey: vi.fn<ExternalBrowserController["pressKey"]>(() => Promise.resolve()),
    reload: vi.fn<ExternalBrowserController["reload"]>(() => Promise.resolve()),
    screenshot: vi.fn<ExternalBrowserController["screenshot"]>(() => Promise.resolve({
      data: "iVBORw0KGgo=",
      height: 720,
      mimeType: "image/jpeg",
      width: 1280,
    })),
    scroll: vi.fn<ExternalBrowserController["scroll"]>(() => Promise.resolve()),
    select: vi.fn<ExternalBrowserController["select"]>(() => Promise.resolve()),
    stopLoading: vi.fn<ExternalBrowserController["stopLoading"]>(() => Promise.resolve()),
    typeText: vi.fn<ExternalBrowserController["typeText"]>(() => Promise.resolve()),
  } as unknown as ExternalBrowserController;

  const plugin = createLocalBrowserToolPlugin<ToolHandlerExecutionContext>({
    controller,
    getConfig: () => config,
    isAvailable: () => available,
  });

  return {
    controller,
    disconnectMock,
    openMock,
    plugin,
    setAvailable: (next: boolean) => { available = next; },
    setConfig: (patch: Partial<LocalBrowserCdpPluginConfig>) => { config = { ...config, ...patch }; },
  };
}

describe("local-browser-tool-plugin", () => {
  it("gates visibility, skill prerequisites, and dual-browser routing prompt strictly on install state", () => {
    const f = createPluginFixture({ available: false });
    expect(f.plugin.id).toBe(LOCAL_BROWSER_CDP_PLUGIN_ID);
    expect(f.plugin.isAvailable?.({ projectId: "p1" })).toBe(false);
    expect(f.plugin.getDefinitions({ projectId: "p1" })).toEqual([]);
    expect(f.plugin.getPromptSummary?.({ projectId: "p1" })).toBeNull();

    f.setAvailable(true);
    expect(f.plugin.isAvailable?.({ projectId: "p1" })).toBe(true);
    expect(f.plugin.getDefinitions({ projectId: "p1" })).toHaveLength(1);
    expect(f.plugin.getDefinitions({ projectId: "p1" })[0]?.name).toBe("local_browser_control");

    const defaultSummary = f.plugin.getPromptSummary?.({ projectId: "p1" }) ?? "";
    expect(defaultSummary).toContain("browser_control");
    expect(defaultSummary).toContain("local_browser_control");
    expect(defaultSummary).toContain("keep using built-in `browser_control` by default");

    f.setConfig({ preferLocalBrowserByDefault: true });
    expect(f.plugin.getPromptSummary?.({ projectId: "p1" })).toContain("prefer `local_browser_control` first");

    expect(f.plugin.requiredSkill?.("local_browser_control", '{"action":"open","url":"https://a.com"}')).toBe(LOCAL_BROWSER_CDP_SKILL_ID);
    expect(f.plugin.requiredSkill?.("local_browser_control", '{"action":"observe","browserId":"ext:TAB1"}')).toBe(LOCAL_BROWSER_CDP_SKILL_ID);
    for (const action of ["status", "list", "stop", "close", "close_tabs"]) {
      expect(f.plugin.requiredSkill?.("local_browser_control", JSON.stringify({ action }))).toBeNull();
    }
  });

  it("skips pixels when observing forms and polling a wait condition", async () => {
    const f = createPluginFixture({ available: true });
    const ctx = { conversationId: "c1", projectId: "p1", runId: "r1", signal: new AbortController().signal };
    const observation = { elements: [], text: "已保存", title: "设置", url: "https://example.test/", textTruncated: false,
      viewport: { width: 800, height: 600 } };
    const observeDom = vi.fn<ExternalBrowserController["observeDom"]>(() => Promise.resolve(observation));
    f.controller.observeDom = observeDom;
    const observeWithPixels = vi.spyOn(f.controller, "observe");
    const screenshot = vi.spyOn(f.controller, "screenshot");
    const run = (args: object) => f.plugin.execute({ context: ctx, toolName: "local_browser_control",
      rawArguments: JSON.stringify({ ...args, browserId: "ext:TAB1" }) });
    const result = await run({ action: "observe", includeScreenshot: false });
    expect(JSON.parse(result.content)).toMatchObject({ ok: true, value: { text: "已保存", surface: "external_cdp" } });
    expect(result).not.toHaveProperty("modelAttachments");
    const wait = await run({ action: "wait", text: "已保存" });
    expect(JSON.parse(wait.content)).toMatchObject({ ok: true, value: { matched: true } });
    expect(observeDom).toHaveBeenCalledWith("ext:TAB1", ctx.signal, false);
    expect(observeWithPixels).not.toHaveBeenCalled();
    expect(screenshot).not.toHaveBeenCalled();
  });

  it("passes the model's fill value through and never silently erases a field", async () => {
    const f = createPluginFixture({ available: true });
    const fill = vi.spyOn(f.controller, "fill");
    const ctx = { conversationId: "c1", projectId: "p1", runId: "r1", signal: new AbortController().signal };
    const run = (input: object) => f.plugin.execute({
      context: ctx, toolName: "local_browser_control",
      rawArguments: JSON.stringify({ action: "fill", browserId: "ext:TAB1", elementId: "agent-1-6", ...input }),
    });
    for (const invalid of [{}, { text: "", value: "不要清空" }, { text: "A", value: "B" }]) {
      expect(await run(invalid)).toMatchObject({ kind: "completed", isError: true });
    }
    expect(fill).not.toHaveBeenCalled();
    for (const args of [{ value: "湖滨书店" }, { text: "HZ-072" }, { value: "85" }, { text: "  周予安 " }, { text: "" }]) {
      const proposal = await run(args);
      if (proposal.kind !== "approved_action") throw new Error("Expected fill approval before input");
      expect((await proposal.action.execute()).isError).toBe(false);
      expect(fill).toHaveBeenLastCalledWith("ext:TAB1", "agent-1-6", args.text ?? args.value, ctx.signal);
    }
  });

  it("separates direct read-only inspection from approved actions, attaches screenshots, and returns fallback guidance when missing", async () => {
    const f = createPluginFixture({ available: true });
    const ctx = { conversationId: "c1", projectId: "p1", runId: "r1", signal: new AbortController().signal };

    const status = await f.plugin.execute({ context: ctx, rawArguments: '{"action":"status"}', toolName: "local_browser_control" });
    expect(status).toMatchObject({ kind: "completed", isError: false });
    expect(JSON.parse(status.content)).toMatchObject({ ok: true, value: { surface: "external_cdp" } });

    const obs = await f.plugin.execute({ context: ctx, rawArguments: '{"action":"observe","browserId":"ext:TAB1"}', toolName: "local_browser_control" });
    expect(obs).toMatchObject({
      isError: false,
      kind: "completed",
      modelAttachments: [expect.objectContaining({ source: "browser" })],
    });

    const preparedOpen = await f.plugin.execute({
      context: ctx,
      rawArguments: '{"action":"open","url":"https://portal.example.com","browser":"edge"}',
      toolName: "local_browser_control",
    });
    expect(preparedOpen.kind).toBe("approved_action");
    if (preparedOpen.kind !== "approved_action") throw new Error("expected approved_action");
    expect(preparedOpen.action.permissionTool).toBe("local_browser_control");

    f.openMock.mockRejectedValueOnce(new ExternalBrowserError("EXTERNAL_BROWSER_NOT_FOUND", "no browser"));
    const notFound = await preparedOpen.action.execute();
    expect(notFound).toMatchObject({ isError: true, kind: "completed" });
    const notFoundBody = JSON.parse(notFound.content) as {
      code: string;
      fallbackSuggestion?: string;
      ok: boolean;
    };
    expect(notFoundBody.ok).toBe(false);
    expect(notFoundBody.code).toBe("EXTERNAL_BROWSER_NOT_FOUND");
    expect(notFoundBody.fallbackSuggestion).toContain("browser_control");

    await f.plugin.onRunFinished?.({ conversationId: "c1", runId: "r1", signal: ctx.signal });
    expect(f.disconnectMock).not.toHaveBeenCalled();

    f.setConfig({ keepOpenOnFinish: false });
    await f.plugin.onRunFinished?.({ conversationId: "c1", runId: "r1", signal: ctx.signal });
    expect(f.disconnectMock).toHaveBeenCalledOnce();
  });

  it("keeps the user-approved Chrome connection between runs until disabled", async () => {
    const f = createPluginFixture({ available: true, config: { keepOpenOnFinish: false, connectionMode: "cdp_endpoint" } });
    vi.spyOn(f.controller, "getStatus").mockReturnValue({ ...f.controller.getStatus(), connected: true, connectionKind: "current_chrome" });
    const run = { conversationId: "c1", runId: "r1", signal: new AbortController().signal };
    await f.plugin.onRunFinished?.(run);
    expect(f.disconnectMock).not.toHaveBeenCalled();
    f.setAvailable(false);
    await f.plugin.onRunFinished?.(run);
    expect(f.disconnectMock).toHaveBeenCalledOnce();
  });

  it("exports cross-tab parallel read policy, ARTIFACT_NOT_FOUND mapping, and logical tab groups", async () => {
    expect(getLocalBrowserToolExecutionPolicy(
      "local_browser_control",
      JSON.stringify({ action: "observe", browserId: "ext:TabCaseA" }),
    )).toEqual({ kind: "parallel", group: "read", resourceKey: "local-browser:ext:TabCaseA" });
    expect(getLocalBrowserToolExecutionPolicy(
      "local_browser_control",
      JSON.stringify({ action: "screenshot", browserId: "ext:tabcasea" }),
    )).toEqual({ kind: "parallel", group: "read", resourceKey: "local-browser:ext:tabcasea" });
    for (const raw of [
      JSON.stringify({ action: "open", url: "https://example.com" }),
      JSON.stringify({ action: "create_group", groupTitle: "g1" }),
      JSON.stringify({ action: "observe", browserId: "00000000-0000-4000-8000-000000000001" }),
      "{",
    ]) {
      expect(getLocalBrowserToolExecutionPolicy("local_browser_control", raw)).toEqual({ kind: "serial" });
    }

    const f = createPluginFixture({ available: true });
    expect(f.plugin.requiredSkill?.("local_browser_control", '{"action":"close_group"}')).toBeNull();
    const ctx = { conversationId: "c-group", projectId: "p-1", runId: "r1", signal: new AbortController().signal };

    // Missing tab translates to structured agentError.code = ARTIFACT_NOT_FOUND.
    f.controller.observe = vi.fn(() => Promise.reject(
      new ExternalBrowserError("EXTERNAL_BROWSER_TAB_NOT_FOUND", "找不到目标外部浏览器标签页：ext:MISSING"),
    ));
    const missingTab = await f.plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "observe", browserId: "ext:MISSING" }),
      toolName: "local_browser_control",
    });
    expect(missingTab.isError).toBe(true);
    const missingBody = JSON.parse(missingTab.content) as { agentError: unknown; code: string; ok: boolean };
    expect(missingBody.ok).toBe(false);
    expect(missingBody.code).toBe("EXTERNAL_BROWSER_TAB_NOT_FOUND");
    expect(agentErrorSchema.safeParse(missingBody.agentError).success).toBe(true);
    expect((missingBody.agentError as { code: string }).code).toBe("ARTIFACT_NOT_FOUND");

    // Wire stateful open / listTabs / closeTab mocks for logical grouping lifecycle.
    const live = new Map([
      ["ext:TAB1", { browserId: "ext:TAB1", browserName: "Edge", surface: "external_cdp" as const, targetId: "TAB1", title: "T1", url: "https://a.test" }],
    ]);
    let seq = 2;
    f.openMock.mockImplementation(({ url }: { url: string }) => {
      const targetId = `TAB${seq++}`;
      const tab = { browserId: `ext:${targetId}`, browserName: "Edge", surface: "external_cdp" as const, targetId, title: targetId, url };
      live.set(tab.browserId, tab);
      return Promise.resolve(tab);
    });
    f.controller.listTabs = vi.fn(() => Promise.resolve({ connected: true, browserName: "Edge", tabs: [...live.values()] }));
    f.controller.closeTab = vi.fn((id: string) => {
      live.delete(id);
      return Promise.resolve();
    });

    const run = (raw: unknown) => f.plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify(raw),
      toolName: "local_browser_control",
    });

    const openProposal = await run({ action: "open", url: "https://b.test", groupTitle: "外部核对", groupColor: "green" });
    if (openProposal.kind !== "approved_action") throw new Error("expected approved_action");
    const opened = JSON.parse((await openProposal.action.execute()).content) as {
      value: { browserId: string; group: { groupId: string; tabIds: string[]; color: string }; tabGroupScope: string };
    };
    expect(opened.value.tabGroupScope).toBe("logical");
    expect(opened.value.group).toMatchObject({ color: "green", tabIds: ["ext:TAB2"] });
    const groupId = opened.value.group.groupId;

    await run({ action: "group_tabs", browserIds: ["ext:TAB1"], groupId });
    await run({ action: "update_group", groupId, collapsed: true, groupColor: "pink" });

    const listed = JSON.parse((await run({ action: "list" })).content) as {
      value: { groups: Array<{ groupId: string; color: string; collapsed: boolean; tabIds: string[] }>; tabGroupScope: string; tabs: Array<{ browserId: string; groupId: string | null }> };
    };
    expect(listed.value.tabGroupScope).toBe("logical");
    expect(listed.value.groups).toEqual([
      expect.objectContaining({ groupId, color: "pink", collapsed: true, tabIds: ["ext:TAB2", "ext:TAB1"] }),
    ]);

    const closeProposal = await run({ action: "close_group", groupId });
    if (closeProposal.kind !== "approved_action") throw new Error("expected approved_action");
    const closed = JSON.parse((await closeProposal.action.execute()).content) as {
      value: { closedBrowserIds: string[]; closedGroup: boolean; tabGroupScope: string };
    };
    expect(closed.value.closedGroup).toBe(true);
    expect(closed.value.closedBrowserIds).toEqual(["ext:TAB2", "ext:TAB1"]);
    expect(live.size).toBe(0);
  });
});
