import { describe, expect, it, vi } from "vitest";

import { BrowserToolPlugin, BROWSER_TOOL_NAMES, getBrowserToolExecutionPolicy } from "./browser-tool-plugin.js";
import { WorkspaceBrowserTabController } from "../tools/workspace-browser-tab-controller.js";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const PROJECT_ID = "00000000-0000-4000-8000-000000000002";
const BROWSER_ID = "00000000-0000-4000-8000-000000000003";
const OTHER_CONVERSATION_ID = "00000000-0000-4000-8000-000000000006";
const UNAVAILABLE_TAB_RESULT = {
  ok: false,
  agentError: {
    code: "ARTIFACT_NOT_FOUND",
    retryable: false,
    message: '该标签页在当前对话中已不可用。请调用 browser_control(action="list") 获取当前可用的标签页 ID。',
  },
};

describe("BrowserToolPlugin", () => {
  it("opens the warning tab but reports a certificate failure, without leaking the query or requesting new arguments", async () => {
    const tabs = new WorkspaceBrowserTabController();
    const opened = vi.fn((r: { requestId: string }) => {
      tabs.confirmOpened({ requestId: r.requestId, resolvedName: "test" });
      return true;
    });
    tabs.onOpenRequested(opened);
    const browser = { open: vi.fn().mockResolvedValue({
      sessionId: BROWSER_ID, title: "test", url: "https://example.test/?token=private",
      canGoBack: false, canGoForward: false, isLoading: false, zoomPercent: 100,
      navigationError: { code: "ERR_CERT_AUTHORITY_INVALID", message: "untrusted", retryable: false },
    }), close: vi.fn() };
    const plugin = new BrowserToolPlugin(browser as unknown as ConstructorParameters<typeof BrowserToolPlugin>[0], tabs);
    const proposal = await plugin.execute({ conversationId: CONVERSATION_ID, projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "open", url: "https://example.test/?token=private" }),
      signal: new AbortController().signal, toolName: BROWSER_TOOL_NAMES.control });
    if (proposal.kind !== "approved_action") throw Error("missing approval");
    const result = await proposal.action.execute();
    expect(opened).toHaveBeenCalledOnce();
    expect(browser.close).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content).toContain("ERR_CERT_AUTHORITY_INVALID");
    expect(result.content).not.toMatch(/fix_arguments|private/);
  });
  it("parallelizes only tab-scoped observations and screenshots", () => {
    const getPolicy = (action: string, browserId = BROWSER_ID) =>
      getBrowserToolExecutionPolicy(BROWSER_TOOL_NAMES.control, JSON.stringify({ action, browserId }));
    const expected = { kind: "parallel", group: "read", resourceKey: "browser:" + BROWSER_ID };
    expect(getPolicy("observe")).toEqual(expected);
    expect(getPolicy("screenshot")).toEqual(expected);
    expect(getPolicy("observe", BROWSER_ID.toUpperCase())).toEqual(expected);
    for (const action of ["open", "navigate", "click", "wait", "list", "close_tabs"]) {
      expect(getPolicy(action)).toEqual({ kind: "serial" });
    }
    expect(getPolicy("observe", "ext:example")).toEqual({ kind: "serial" });
    expect(getBrowserToolExecutionPolicy(BROWSER_TOOL_NAMES.control, "{")).toEqual({ kind: "serial" });
  });
  it.each(["selected", "except", "all"] as const)("discovers manual tabs and closes %s tabs only after approval", async (mode) => {
    const ids = [BROWSER_ID, "00000000-0000-4000-8000-000000000004", "00000000-0000-4000-8000-000000000005"];
    const session = (id: string) => ({ sessionId: id, title: id, url: "https://example.test/", zoomPercent: 100, isLoading: false, canGoBack: false, canGoForward: false });
    const alive = new Set(ids);
    const browser = { back: vi.fn(), capture: vi.fn().mockResolvedValue({ data: "aGVsbG8=", height: 600, width: 800, mimeType: "image/jpeg" }), close: vi.fn(({ sessionId }: { sessionId: string }) => { alive.delete(sessionId); }),
      forward: vi.fn(), getSession: vi.fn(({ sessionId }: { sessionId: string }) => session(sessionId)), interact: vi.fn(), navigate: vi.fn(),
      observe: vi.fn().mockResolvedValue({ text: "Current page", title: "Example", elements: [] }), open: vi.fn(), reload: vi.fn(), stop: vi.fn(),
      listForConversation: vi.fn((id: string) => id === CONVERSATION_ID ? [...alive].map(session) : []),
    };
    const tabs = new WorkspaceBrowserTabController(); const closed = vi.fn(() => true); tabs.onCloseRequested(closed);
    const plugin = new BrowserToolPlugin(browser, tabs);
    const execute = (arguments_: unknown) => plugin.execute({ conversationId: CONVERSATION_ID, projectId: PROJECT_ID,
      rawArguments: JSON.stringify(arguments_), signal: new AbortController().signal, toolName: "browser_control" });
    const list = await execute({ action: "list" });
    expect(JSON.parse(list.content)).toMatchObject({ value: { sessions: ids.map(browserId => ({ browserId })) } });
    await execute({ action: "observe", browserId: ids[1] });
    expect(browser.observe).toHaveBeenCalledWith({ sessionId: ids[1] });
    const shown = vi.fn((request: { requestId: string }) => {
      tabs.confirmOpened({ requestId: request.requestId, resolvedName: "Existing page" });
      return true;
    });
    tabs.onOpenRequested(shown);
    const show = await execute({ action: "show", browserId: ids[1] });
    expect(shown).not.toHaveBeenCalled();
    if (show.kind !== "approved_action") throw new Error("Expected approval");
    expect(JSON.parse((await show.action.execute()).content)).toMatchObject({ value: { browserId: ids[1], shown: true } });
    expect(shown).toHaveBeenCalledOnce();
    expect((await execute({ action: "show", browserId: PROJECT_ID })).isError).toBe(true);
    const rejected = await execute({ action: "close_tabs", browserIds: [ids[0], PROJECT_ID] });
    expect(rejected.isError).toBe(true);
    expect(JSON.parse(rejected.content)).toMatchObject({ ok: false, agentError: { code: "ARTIFACT_NOT_FOUND" } });
    expect(browser.close).not.toHaveBeenCalled();
    const invalid = await execute({ action: "close_tabs", browserIds: ids, exceptBrowserIds: [] });
    expect(invalid.isError).toBe(true);
    const proposal = await execute({ action: "close_tabs", ...(mode === "selected" ? { browserIds: [ids[1]] }
      : mode === "except" ? { exceptBrowserIds: [ids[1]] } : {}) });
    expect(browser.close).not.toHaveBeenCalled();
    if (proposal.kind !== "approved_action") throw new Error("Expected approval");
    const result = await proposal.action.execute();
    const expected = mode === "selected" ? [ids[1]] : mode === "except" ? [ids[0], ids[2]] : ids;
    expect(JSON.parse(result.content)).toMatchObject({ value: { closedBrowserIds: expected } });
    expect(closed).toHaveBeenCalledTimes(expected.length);
    expect(browser.close.mock.calls.map(([input]) => input.sessionId)).toEqual(expected);
    tabs.dispose();
  });
  it.each([false, true].flatMap(background => [PROJECT_ID, CONVERSATION_ID].map(projectId => ({ background, projectId }))))("opens and controls an owned browser in $projectId with background=$background", async ({ background, projectId }) => {
    const browser = {
      back: vi.fn(),
      capture: vi.fn().mockResolvedValue({ data: "aGVsbG8=", height: 600, mimeType: "image/jpeg", width: 800 }),
      close: vi.fn(),
      forward: vi.fn(),
      getSession: vi.fn().mockReturnValue({
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Example",
        url: "https://example.test/",
        zoomPercent: 100,
      }),
      interact: vi.fn().mockResolvedValue(undefined),
      navigate: vi.fn().mockResolvedValue(undefined),
      observe: vi.fn().mockResolvedValue({
        elements: [{
          bounds: { height: 30, width: 200, x: 10, y: 20 },
          id: "agent-1-0",
          name: "search",
          role: "input",
          tagName: "input",
          text: "Search",
        }],
        text: "Search the web",
        textTruncated: false,
        title: "Example",
        url: "https://example.test/",
        viewport: { height: 600, width: 800 },
      }),
      open: vi.fn().mockResolvedValue({
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Example",
        url: "https://example.test/",
        zoomPercent: 100,
      }),
      reload: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
    };
    const tabs = new WorkspaceBrowserTabController();
    const tabRequested = vi.fn((request: { requestId: string }) => {
      tabs.confirmOpened({ requestId: request.requestId, resolvedName: "资料 (1)" });
      return true;
    });
    tabs.onOpenRequested(tabRequested);
    const plugin = new BrowserToolPlugin(browser, tabs);

    expect(plugin.getDefinitions().map((definition) => definition.name)).toEqual([
      BROWSER_TOOL_NAMES.control,
    ]);
    expect(plugin.getDefinitions()[0]?.description).toContain("Reuse browserId; list only to recover unknown IDs");
    expect(plugin.getDefinitions()[0]?.description).toContain("without a preliminary observe or duplicate image");

    const openProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "open", background, name: "资料", url: "https://example.test" }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(browser.open).not.toHaveBeenCalled();
    if (openProposal.kind !== "approved_action") throw new Error("Expected browser approval proposal.");
    const opened = await openProposal.action.execute();
    expect(JSON.parse(opened.content)).toMatchObject({
      ok: true,
      value: { browserId: BROWSER_ID, background, resolvedName: background ? "资料" : "资料 (1)" },
    });
    expect(tabRequested).toHaveBeenCalledTimes(1);
    expect(browser.open).toHaveBeenCalledWith({ url: "https://example.test" }, background
      ? expect.objectContaining({ background: { width: 1280, height: 800 } }) : undefined);

    const listed = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "list" }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(JSON.parse(listed.content)).toMatchObject({
      ok: true,
      value: { sessions: [{ sessionId: BROWSER_ID, title: "Example" }] },
    });

    const directScreenshot = await plugin.execute({
      conversationId: CONVERSATION_ID, projectId,
      rawArguments: JSON.stringify({ action: "screenshot", browserId: BROWSER_ID }),
      signal: new AbortController().signal, toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(directScreenshot.isError).toBe(false);
    expect(browser.observe).not.toHaveBeenCalled();
    expect(browser.capture).toHaveBeenCalledOnce();

    const observed = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "observe", browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(JSON.parse(observed.content)).toMatchObject({
      ok: true,
      value: { elements: [{ id: "agent-1-0" }], title: "Example", coordinateSpace: "screenshot_css_pixels", width: 800, height: 600 },
    });
    expect(observed.kind === "completed" ? observed.modelAttachments : undefined).toEqual([
      expect.objectContaining({ data: "aGVsbG8=", kind: "image", source: "browser" }),
    ]);
    expect(browser.capture).toHaveBeenCalledTimes(2);

    const lightweight = await plugin.execute({
      conversationId: CONVERSATION_ID, projectId, signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
      rawArguments: JSON.stringify({ action: "observe", browserId: BROWSER_ID, includeScreenshot: false }),
    });
    expect(JSON.parse(lightweight.content)).toMatchObject({ ok: true, value: { browserId: BROWSER_ID, elements: [{ id: "agent-1-0" }] } });
    expect(lightweight).not.toHaveProperty("modelAttachments");
    expect(browser.capture).toHaveBeenCalledTimes(2);

    const screenshot = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "screenshot", browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(JSON.parse(screenshot.content)).toMatchObject({
      ok: true,
      value: { coordinateSpace: "screenshot_css_pixels", height: 600, width: 800 },
    });
    expect(screenshot.kind === "completed" ? screenshot.modelAttachments : undefined).toEqual([
      expect.objectContaining({ data: "aGVsbG8=", kind: "image", source: "browser" }),
    ]);

    const clickProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({
        action: "click",
        browserId: BROWSER_ID,
        button: "right",
        x: 320,
        y: 240,
      }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    if (clickProposal.kind !== "approved_action") throw new Error("Expected browser approval proposal.");
    await clickProposal.action.execute();
    expect(browser.interact).toHaveBeenCalledWith({
      button: "right",
      clickCount: 1,
      kind: "click",
      sessionId: BROWSER_ID,
      x: 320,
      y: 240,
    });
    browser.interact.mockClear();

    const fillProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({
        action: "fill",
        browserId: BROWSER_ID,
        elementId: "agent-1-0",
        text: "agent tools",
      }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(browser.interact).not.toHaveBeenCalled();
    if (fillProposal.kind !== "approved_action") throw new Error("Expected browser approval proposal.");
    const filled = await fillProposal.action.execute();
    expect(JSON.parse(filled.content)).toEqual({
      ok: true,
      value: { browserId: BROWSER_ID, performed: "fill" },
    });
    expect(browser.interact).toHaveBeenCalledWith({
      elementId: "agent-1-0",
      kind: "fill",
      sessionId: BROWSER_ID,
      text: "agent tools",
    });

    const closeRequested = vi.fn(() => true);
    tabs.onCloseRequested(closeRequested);
    const aliasProposal = await plugin.execute({
      conversationId: CONVERSATION_ID, projectId,
      rawArguments: JSON.stringify({ action: "fill", browserId: BROWSER_ID, elementId: "agent-1-0", value: "湖滨书店" }),
      signal: new AbortController().signal, toolName: BROWSER_TOOL_NAMES.control,
    });
    if (aliasProposal.kind !== "approved_action") throw new Error("Expected fill approval");
    await aliasProposal.action.execute();
    expect(browser.interact).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "fill", text: "湖滨书店" }));

    const closeProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "close", browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(closeRequested).not.toHaveBeenCalled();
    expect(browser.close).not.toHaveBeenCalled();
    if (closeProposal.kind !== "approved_action") throw new Error("Expected browser approval proposal.");
    const foreignTab = await plugin.execute({
      conversationId: OTHER_CONVERSATION_ID,
      projectId,
      rawArguments: JSON.stringify({ action: "close", browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    expect(foreignTab.isError).toBe(true);
    expect(JSON.parse(foreignTab.content)).toMatchObject(UNAVAILABLE_TAB_RESULT);
    expect(browser.close).not.toHaveBeenCalled();
    const closed = await closeProposal.action.execute();
    expect(JSON.parse(closed.content)).toEqual({
      ok: true,
      value: { browserId: BROWSER_ID, closed: true },
    });
    expect(closeRequested).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledWith({ sessionId: BROWSER_ID });
    if (background) {
      const reopened = await plugin.execute({ conversationId: CONVERSATION_ID, projectId: PROJECT_ID,
        rawArguments: JSON.stringify({ action: "open", background: true, width: 620, height: 900, url: "https://example.test" }),
        signal: new AbortController().signal, toolName: BROWSER_TOOL_NAMES.control });
      if (reopened.kind !== "approved_action") throw new Error("Expected background approval.");
      await reopened.action.execute();
      plugin.closeBackground(PROJECT_ID);
      expect(browser.close).toHaveBeenCalledTimes(1);
      plugin.closeBackground(CONVERSATION_ID);
      expect(browser.close).toHaveBeenCalledTimes(2);
      plugin.closeBackground(CONVERSATION_ID);
      expect(browser.close).toHaveBeenCalledTimes(2);
      for (const staleArguments of [
        { action: "observe", browserId: BROWSER_ID },
        { action: "close", browserId: BROWSER_ID },
        { action: "close_tabs", browserIds: [BROWSER_ID] },
      ]) {
        const stale = await plugin.execute({
          conversationId: CONVERSATION_ID,
          projectId,
          rawArguments: JSON.stringify(staleArguments),
          signal: new AbortController().signal,
          toolName: BROWSER_TOOL_NAMES.control,
        });
        expect(stale.isError).toBe(true);
        expect(JSON.parse(stale.content)).toMatchObject(UNAVAILABLE_TAB_RESULT);
      }
      expect(browser.close).toHaveBeenCalledTimes(2);
    }
  });

  it("keeps legacy browser names executable without advertising them", async () => {
    const browser = {
      back: vi.fn(),
      capture: vi.fn().mockResolvedValue({ data: "aGVsbG8=", height: 600, mimeType: "image/jpeg", width: 800 }),
      close: vi.fn(),
      forward: vi.fn(),
      getSession: vi.fn(),
      interact: vi.fn(),
      navigate: vi.fn(),
      observe: vi.fn().mockResolvedValue({
        elements: [],
        text: "Legacy",
        textTruncated: false,
        title: "Legacy",
        url: "https://example.test/",
        viewport: { height: 600, width: 800 },
      }),
      open: vi.fn(),
      reload: vi.fn(),
      stop: vi.fn(),
    };
    const plugin = new BrowserToolPlugin(browser, new WorkspaceBrowserTabController());

    expect(plugin.getDefinitions().map((definition) => definition.name)).not.toContain(BROWSER_TOOL_NAMES.observe);
    const result = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.observe,
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content)).toMatchObject(UNAVAILABLE_TAB_RESULT);
  });

  it("resamples smooth curve drags and returns settled title/url on navigate", async () => {
    const browser = {
      back: vi.fn(),
      capture: vi.fn().mockResolvedValue({ data: "aGVsbG8=", height: 600, mimeType: "image/jpeg", width: 800 }),
      close: vi.fn(),
      forward: vi.fn(),
      getSession: vi.fn().mockReturnValue({
        canGoBack: true,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Docs Guide",
        url: "https://example.test/docs",
        zoomPercent: 100,
      }),
      interact: vi.fn().mockResolvedValue(undefined),
      navigate: vi.fn().mockResolvedValue(undefined),
      observe: vi.fn(),
      open: vi.fn(),
      reload: vi.fn(),
      stop: vi.fn(),
      listForConversation: vi.fn(() => [{
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Start",
        url: "https://example.test/",
        zoomPercent: 100,
      }]),
    };
    const plugin = new BrowserToolPlugin(browser, new WorkspaceBrowserTabController());

    const navProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "navigate", browserId: BROWSER_ID, url: "https://example.test/docs" }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    if (navProposal.kind !== "approved_action") throw new Error("Expected approval");
    const navResult = await navProposal.action.execute();
    expect(JSON.parse(navResult.content)).toMatchObject({
      ok: true,
      value: { browserId: BROWSER_ID, navigated: true, title: "Docs Guide", url: "https://example.test/docs" },
    });

    const dragProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({
        action: "drag",
        browserId: BROWSER_ID,
        path: [{ x: 10, y: 20 }, { x: 100, y: 180 }, { x: 240, y: 40 }],
        smooth: true,
      }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    if (dragProposal.kind !== "approved_action") throw new Error("Expected approval");
    await dragProposal.action.execute();
    expect(browser.interact).toHaveBeenCalledWith(expect.objectContaining({
      kind: "drag",
      sessionId: BROWSER_ID,
    }));
    const dragCall = browser.interact.mock.calls[0]?.[0] as { path: Array<{ x: number; y: number }> };
    expect(dragCall.path.length).toBeGreaterThan(3);
  });

  it("keeps a background tab open after action=show turns it into a visible tab", async () => {
    const browser = {
      back: vi.fn(),
      capture: vi.fn(),
      close: vi.fn(),
      forward: vi.fn(),
      getSession: vi.fn().mockReturnValue({
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Baidu",
        url: "https://www.baidu.com/",
        zoomPercent: 100,
      }),
      interact: vi.fn(),
      navigate: vi.fn(),
      observe: vi.fn(),
      open: vi.fn().mockResolvedValue({
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: BROWSER_ID,
        title: "Baidu",
        url: "https://www.baidu.com/",
        zoomPercent: 100,
      }),
      reload: vi.fn(),
      stop: vi.fn(),
    };
    const tabs = new WorkspaceBrowserTabController();
    tabs.onOpenRequested((request) => {
      tabs.confirmOpened({ requestId: request.requestId, resolvedName: "百度" });
      return true;
    });
    const plugin = new BrowserToolPlugin(browser, tabs);

    const openProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "open", background: true, url: "https://www.baidu.com" }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    if (openProposal.kind !== "approved_action") throw new Error("Expected approval");
    await openProposal.action.execute();

    const showProposal = await plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify({ action: "show", browserId: BROWSER_ID }),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });
    if (showProposal.kind !== "approved_action") throw new Error("Expected show approval");
    const shown = await showProposal.action.execute();
    expect(JSON.parse(shown.content)).toEqual({ ok: true, value: { browserId: BROWSER_ID, shown: true } });

    plugin.closeBackground(CONVERSATION_ID);
    expect(browser.close).not.toHaveBeenCalled();
  });

  it("creates, joins, updates, syncs, disbands, and closes Chrome-style browser tab groups", async () => {
    const ID_1 = "00000000-0000-4000-8000-000000000011";
    const ID_2 = "00000000-0000-4000-8000-000000000012";
    const ID_3 = "00000000-0000-4000-8000-000000000013";
    const queue = [ID_1, ID_2, ID_3];
    const openMap = new Map<string, { sessionId: string; title: string; url: string }>();
    const makeSession = (sessionId: string, url: string) => ({
      canGoBack: false,
      canGoForward: false,
      isLoading: false,
      sessionId,
      title: `Page ${sessionId.slice(-2)}`,
      url,
      zoomPercent: 100,
    });
    const browser = {
      back: vi.fn(),
      capture: vi.fn(),
      close: vi.fn(({ sessionId }: { sessionId: string }) => { openMap.delete(sessionId); }),
      forward: vi.fn(),
      getSession: vi.fn(({ sessionId }: { sessionId: string }) => ({
        ...makeSession(sessionId, openMap.get(sessionId)?.url ?? "https://example.test/"),
      })),
      interact: vi.fn(),
      navigate: vi.fn(),
      observe: vi.fn(),
      open: vi.fn(({ url }: { url: string }) => {
        const id = queue.shift()!;
        const s = makeSession(id, url);
        openMap.set(id, s);
        return Promise.resolve(s);
      }),
      reload: vi.fn(),
      stop: vi.fn(),
    };
    const tabs = new WorkspaceBrowserTabController();
    tabs.onOpenRequested((request) => {
      tabs.confirmOpened({ requestId: request.requestId, resolvedName: request.requestedName ?? request.session.title });
      return true;
    });
    const syncedEvents: Array<{ conversationId: string; groups: unknown[] }> = [];
    tabs.onGroupsUpdated((event) => {
      syncedEvents.push(event);
      return true;
    });
    const closedTabs: string[] = [];
    tabs.onCloseRequested((request) => {
      closedTabs.push(request.sessionId);
      return true;
    });

    const plugin = new BrowserToolPlugin(browser, tabs);
    const run = (arguments_: unknown) => plugin.execute({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      rawArguments: JSON.stringify(arguments_),
      signal: new AbortController().signal,
      toolName: BROWSER_TOOL_NAMES.control,
    });

    const open1 = await run({ action: "open", url: "https://a.test", groupTitle: "调研任务", groupColor: "purple" });
    if (open1.kind !== "approved_action") throw new Error("expected approved_action");
    const open1Result = JSON.parse((await open1.action.execute()).content) as { ok: boolean; value: { browserId: string; group: { groupId: string; tabIds: string[]; color: string } } };
    expect(open1Result.ok).toBe(true);
    const groupId = open1Result.value.group.groupId;
    expect(open1Result.value.group.color).toBe("purple");
    expect(syncedEvents.at(-1)?.groups).toHaveLength(1);

    const open2 = await run({ action: "open", url: "https://b.test", groupTitle: "调研任务" });
    if (open2.kind !== "approved_action") throw new Error("expected approved_action");
    const open2Result = JSON.parse((await open2.action.execute()).content) as { value: { group: { groupId: string; tabIds: string[] } } };
    expect(open2Result.value.group.groupId).toBe(groupId);
    expect(open2Result.value.group.tabIds).toEqual([ID_1, ID_2]);

    const updated = JSON.parse((await run({
      action: "update_group",
      groupId,
      groupTitle: "竞品对比",
      groupColor: "orange",
      collapsed: true,
    })).content) as { value: { group: { title: string; color: string; collapsed: boolean } } };
    expect(updated.value.group).toMatchObject({ title: "竞品对比", color: "orange", collapsed: true });

    const open3 = await run({ action: "open", url: "https://c.test" });
    if (open3.kind !== "approved_action") throw new Error("expected approved_action");
    await open3.action.execute();

    const createdGroup = JSON.parse((await run({
      action: "create_group",
      browserIds: [ID_3],
      groupColor: "cyan",
      groupTitle: "保留组",
    })).content) as { value: { group: { groupId: string; tabIds: string[] } } };
    const secondGroupId = createdGroup.value.group.groupId;
    expect(createdGroup.value.group.tabIds).toEqual([ID_3]);

    // Ungroup ID_2 and verify list reports groups & groupId on sessions.
    await run({ action: "group_tabs", browserIds: [ID_2], groupId: null });
    const listed = JSON.parse((await run({ action: "list" })).content) as {
      value: {
        groups: Array<{ groupId: string }>;
        sessions: Array<{ browserId: string; groupId: string | null }>;
      };
    };
    expect(listed.value.groups).toHaveLength(2);
    expect(listed.value.sessions.find((s) => s.browserId === ID_1)?.groupId).toBe(groupId);
    expect(listed.value.sessions.find((s) => s.browserId === ID_2)?.groupId).toBeNull();
    expect(listed.value.sessions.find((s) => s.browserId === ID_3)?.groupId).toBe(secondGroupId);

    // Invalid group ID emits structured ARTIFACT_NOT_FOUND.
    const missing = await run({ action: "close_group", groupId: "00000000-0000-4000-8000-000000000999" });
    expect(missing.isError).toBe(true);
    expect(JSON.parse(missing.content)).toMatchObject({ ok: false, agentError: { code: "ARTIFACT_NOT_FOUND" } });

    // close_group with keepTabs=true dissolves group immediately without closing ID_3.
    const disbanded = await run({ action: "close_group", groupId: secondGroupId, keepTabs: true });
    expect(disbanded.kind).toBe("completed");
    expect(JSON.parse(disbanded.content)).toMatchObject({
      ok: true,
      value: { closedGroup: true, keepTabs: true, keptBrowserIds: [ID_3] },
    });
    expect(openMap.has(ID_3)).toBe(true);

    // close_group without keepTabs prepares approval and closes grouped tabs only.
    const closeProposal = await run({ action: "close_group", groupId });
    if (closeProposal.kind !== "approved_action") throw new Error("expected approved_action");
    expect(openMap.has(ID_1)).toBe(true);
    const closedResult = JSON.parse((await closeProposal.action.execute()).content) as {
      value: { closedBrowserIds: string[]; closedGroup: boolean };
    };
    expect(closedResult.value).toMatchObject({ closedBrowserIds: [ID_1], closedGroup: true });
    expect(closedTabs).toEqual([ID_1]);
    expect(openMap.has(ID_1)).toBe(false);
    expect(openMap.has(ID_2)).toBe(true);
    tabs.dispose();
  });
});
