// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { LazyMotion, domMax } from "motion/react";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { AppTitlebar } from "../../../components/layout/app-titlebar.js";
import { LIVE_PANEL_RESIZE_EVENT, type LivePanelResizeDetail } from "../../../components/layout/live-panel-resize.js";
import { SplitLayoutControl } from "../../../components/layout/split-layout-control.js";
import { MockAgentClient } from "@agent/client";
import { beginWorkbenchDrag, clearActiveWorkbenchDrag } from "../../../shared/ui/conversation-drag.js";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { createProjectSession, type ProjectSession } from "../../projects/sessions/project-session-model.js";
import { findComposerInput, getComposerValue } from "../composer/composer-test-utils.js";
import { WorkbenchSplitGrid } from "./workbench-split-grid.js";
import { WorkbenchSplitPaneBar } from "./workbench-split-pane-bar.js";
import {
  allPanes,
  applySplitPreset,
  createSinglePaneLayout,
  dropTabOnPane,
  MAX_SPLIT_PANES,
  resizeSplitChildren,
  splitPane,
  topEdgePanes,
  totalPaneCount,
} from "./workbench-split-model.js";
import { computeTitlebarSplitGroupWidths } from "./workbench-split-resize.js";
import { ConversationWorkspace } from "../workspace-content.js";

let root: Root | undefined;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  useWorkbenchUiStore.setState({ activeActivity: "conversations", teamChatTarget: null });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

afterEach(() => {
  clearActiveWorkbenchDrag();
  clearMessages();
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  delete document.body.dataset.resizingPanel;
  delete document.body.dataset.resizingAxis;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}

function makeSession(id: string, title: string, extra: Partial<ProjectSession> = {}): ProjectSession {
  return {
    ...createProjectSession(null, [], id),
    title,
    ...extra,
  };
}

function createSyntheticDataTransfer(): DataTransfer {
  const store = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "all",
    getData: (type: string) => store.get(type) ?? "",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
  } as unknown as DataTransfer;
}

function dispatchDrag(
  target: Element,
  type: "dragstart" | "dragend" | "dragover" | "drop" | "dragleave",
  coords: { clientX?: number; clientY?: number } = {},
  dataTransfer: DataTransfer = createSyntheticDataTransfer(),
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX ?? 0,
    clientY: coords.clientY ?? 0,
  });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  act(() => {
    target.dispatchEvent(event);
  });
}

function startConversationDrag(
  transfer: DataTransfer,
  session: ProjectSession,
  sourcePaneId?: string,
): void {
  beginWorkbenchDrag(transfer, {
    kind: "conversation",
    tabId: session.id,
    title: session.title,
    conversation: {
      id: session.id,
      projectId: session.projectId,
      teamId: session.teamId,
      threadKind: session.threadKind,
      title: session.title,
    },
    ...(sourcePaneId === undefined ? {} : { sourcePaneId }),
  });
}

describe("conversation drag @mention and split-screen DnD", () => {
  it("shows live @mention overlay when dragging a conversation over composer, inserts mention on drop, and blocks self-mention", async () => {
    const client = new MockAgentClient();
    const convCurrent = await client.createConversation({ projectId: null });
    const sessionCurrent = makeSession(convCurrent.id, "当前主对话");
    const sideSession = makeSession("side-conv-1", "后端接口联调");

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <ConversationWorkspace
              agentClient={client}
              project={null}
              relatedSessions={[sessionCurrent, sideSession]}
              session={sessionCurrent}
            />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    const composerForm = container.querySelector<HTMLFormElement>("form.conversation-workspace__composer")!;
    const composerSurface = container.querySelector<HTMLElement>(".conversation-workspace__composer-surface")!;
    const textarea = findComposerInput(container);
    expect(composerForm).not.toBeNull();
    expect(composerSurface.dataset.mentionDroppable).toBe("true");

    const transfer = createSyntheticDataTransfer();
    startConversationDrag(transfer, sideSession);

    dispatchDrag(composerForm, "dragover", { clientX: 120, clientY: 120 }, transfer);
    expect(composerSurface.dataset.mentionDrop).toBe("active");
    expect(composerSurface.textContent).toContain("松手以 @引用「后端接口联调」");

    dispatchDrag(composerForm, "drop", { clientX: 120, clientY: 120 }, transfer);
    expect(getComposerValue(textarea)).toContain("@后端接口联调 ");
    expect(composerSurface.querySelector("[data-composer-reference-icon]")).not.toBeNull();
    expect(composerSurface.querySelector("[data-composer-query]")?.textContent).toContain("后端接口联调");
    expect(composerSurface.dataset.mentionDrop).toBeUndefined();

    // Dragging the active conversation onto itself shows invalid state and inserts nothing.
    startConversationDrag(transfer, sessionCurrent);
    const beforeValue = getComposerValue(textarea);
    dispatchDrag(composerForm, "dragover", { clientX: 120, clientY: 120 }, transfer);
    expect(composerSurface.dataset.mentionDrop).toBe("invalid");
    dispatchDrag(composerForm, "drop", { clientX: 120, clientY: 120 }, transfer);
    expect(getComposerValue(textarea)).toBe(beforeValue);
  });

  async function renderSplitGridHarness(options: {
    client: MockAgentClient;
    sessions: readonly ProjectSession[];
    getLayout: () => ReturnType<typeof createSinglePaneLayout>;
    onDropTab: (paneId: string, zone: Parameters<typeof dropTabOnPane>[2], tabId: string, sourcePaneId?: string) => void;
    buildTabs: (paneId: string) => Array<{ id: string; isRunning: boolean; title: string }>;
  }): Promise<void> {
    const layout = options.getLayout();
    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <WorkbenchSplitGrid
              activeProject={null}
              activeSession={options.sessions[0] ?? null}
              agentClient={options.client}
              agents={[]}
              buildPaneTabs={(pane) => options.buildTabs(pane.id)}
              canAddProjects={false}
              isAddingProject={false}
              isCreatingSession={false}
              isSplitMode={totalPaneCount(layout) > 1}
              layout={layout}
              locateTimelineItem={null}
              openTeamChatInstanceIds={[]}
              projects={[]}
              protectedSessionIds={options.sessions.map((item) => item.id)}
              sessions={options.sessions}
              teamInstances={[]}
              onAddProject={() => Promise.resolve(null)}
              onCloseOtherTabsInPane={() => undefined}
              onClosePane={() => undefined}
              onCloseTabInPane={() => undefined}
              onCreateProjectSession={() => undefined}
              onCreateTemporarySession={() => undefined}
              onDropTabOnPane={options.onDropTab}
              onFocusPane={() => undefined}
              onForkConversation={() => Promise.resolve()}
              onKeepTabInPane={() => undefined}
              onLocateConversationItem={() => undefined}
              onLocateProject={() => undefined}
              onLocateSession={() => undefined}
              onMoveTabInPane={() => undefined}
              onNavigateToTeamConversation={() => undefined}
              onOpenGitReview={() => undefined}
              onOpenProjectFile={() => undefined}
              onOpenTabInPane={() => undefined}
              onOpenTeamConversation={() => undefined}
              onProjectSelected={() => undefined}
              onRefreshSessions={() => Promise.resolve()}
              onResizeSplitChildren={() => undefined}
              onSelectTabInPane={() => undefined}
              onSessionSelected={() => undefined}
              onSessionUpdated={() => undefined}
              onSessionViewed={() => undefined}
              onSplitPane={() => undefined}
            />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });
  }

  it("previews 4-way splits in single pane and continues recognizing 4-way splits after splitting left/right", async () => {
    const client = new MockAgentClient();
    const s1 = makeSession((await client.createConversation({ projectId: null })).id, "会话一");
    const s2 = makeSession((await client.createConversation({ projectId: null })).id, "会话二");
    const s3 = makeSession((await client.createConversation({ projectId: null })).id, "会话三");
    const sessions = [s1, s2, s3];

    let layout = createSinglePaneLayout({ ids: [s1.id], previewId: null }, s1.id);
    const buildTabs = (paneId: string) => {
      const pane = allPanes(layout).find((candidate) => candidate.id === paneId);
      if (pane === undefined) return [];
      return pane.tabs.ids.map((id) => ({
        id,
        isRunning: false,
        title: sessions.find((item) => item.id === id)?.title ?? id,
      }));
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const renderGrid = () => renderSplitGridHarness({
      client,
      sessions,
      getLayout: () => layout,
      onDropTab: (paneId, zone, tabId, sourcePaneId) => {
        layout = dropTabOnPane(layout, paneId, zone, tabId, sourcePaneId);
      },
      buildTabs,
    });

    await renderGrid();

    const splitRoot = container.querySelector<HTMLElement>(".workbench-split-root")!;
    vi.spyOn(splitRoot, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
    const singleComposerSurface = container.querySelector<HTMLElement>(".conversation-workspace__composer-surface")!;
    vi.spyOn(singleComposerSurface, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 470, 560, 110));

    const transfer = createSyntheticDataTransfer();
    startConversationDrag(transfer, s2);
    await act(async () => {
      await flush();
    });
    expect(singleComposerSurface.dataset.mentionDrop).toBe("ready");

    for (const [coords, expectedZone, expectedLabel] of [
      [{ clientX: 140, clientY: 240 }, "left", "左侧分屏"],
      [{ clientX: 650, clientY: 240 }, "right", "右侧分屏"],
      [{ clientX: 400, clientY: 90 }, "top", "上方分屏"],
      [{ clientX: 400, clientY: 390 }, "bottom", "下方分屏"],
    ] as const) {
      dispatchDrag(splitRoot, "dragover", coords, transfer);
      const previewEl = container.querySelector<HTMLElement>(".workbench-split-drop-preview");
      expect(previewEl?.dataset.dropZone).toBe(expectedZone);
      expect(previewEl?.textContent).toContain(expectedLabel);
    }

    // Moving onto composer clears the split preview even though composer calls stopPropagation().
    dispatchDrag(singleComposerSurface, "dragover", { clientX: 400, clientY: 520 }, transfer);
    expect(container.querySelector(".workbench-split-drop-preview")).toBeNull();
    expect(singleComposerSurface.dataset.mentionDrop).toBe("active");

    dispatchDrag(splitRoot, "drop", { clientX: 650, clientY: 240 }, transfer);
    await renderGrid();

    // 2 left/right panes, both top-edge (bars live in AppTitlebar).
    expect(totalPaneCount(layout)).toBe(2);
    expect(container.querySelectorAll(".workbench-split-pane")).toHaveLength(2);
    expect(container.querySelectorAll(".workbench-split-pane__bar")).toHaveLength(0);

    // Drag another conversation into the ALREADY split 2-pane workspace (Pane 2).
    const pane1 = container.querySelectorAll<HTMLElement>(".workbench-split-pane")[0]!;
    const pane2 = container.querySelectorAll<HTMLElement>(".workbench-split-pane")[1]!;
    vi.spyOn(pane1, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));
    vi.spyOn(pane2, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 0, 400, 600));
    const pane2ComposerSurface = pane2.querySelector<HTMLElement>('.conversation-workspace__composer-surface[data-mention-droppable="true"]')!;
    vi.spyOn(pane2ComposerSurface, "getBoundingClientRect").mockReturnValue(new DOMRect(430, 480, 340, 100));

    // Hidden cached composer surfaces inside aria-hidden containers must not hijack active bounds.
    const hiddenWrapper = document.createElement("div");
    hiddenWrapper.className = "hidden";
    hiddenWrapper.setAttribute("aria-hidden", "true");
    const fakeHiddenSurface = document.createElement("div");
    fakeHiddenSurface.className = "conversation-workspace__composer-surface";
    fakeHiddenSurface.dataset.mentionDroppable = "true";
    vi.spyOn(fakeHiddenSurface, "getBoundingClientRect").mockReturnValue(new DOMRect(410, 50, 380, 400));
    hiddenWrapper.append(fakeHiddenSurface);
    pane2.prepend(hiddenWrapper);

    startConversationDrag(transfer, s3);
    for (const [coords, expectedZone] of [
      [{ clientX: 460, clientY: 240 }, "left"],
      [{ clientX: 740, clientY: 240 }, "right"],
      [{ clientX: 600, clientY: 80 }, "top"],
      [{ clientX: 600, clientY: 410 }, "bottom"],
    ] as const) {
      dispatchDrag(pane2, "dragover", coords, transfer);
      expect(pane2.querySelector<HTMLElement>(".workbench-split-drop-preview")?.dataset.dropZone).toBe(expectedZone);
    }

    // Hovering over the divider between Pane 1 and Pane 2 resolves seamlessly to nearest pane without losing preview.
    const colDivider = container.querySelector<HTMLElement>(".workbench-split-divider--vertical")!;
    dispatchDrag(colDivider, "dragover", { clientX: 398, clientY: 240 }, transfer);
    expect(pane1.querySelector<HTMLElement>(".workbench-split-drop-preview")?.dataset.dropZone).toBe("right");

    // Hovering over Pane 2's active composer clears split preview & triggers @mention.
    dispatchDrag(pane2ComposerSurface, "dragover", { clientX: 600, clientY: 530 }, transfer);
    expect(container.querySelector(".workbench-split-drop-preview")).toBeNull();
    expect(pane2ComposerSurface.dataset.mentionDrop).toBe("active");

    // Dragging a non-conversation tab (`kind: "tab"`) over Pane 2's composer splits instead of hitting a dead zone.
    beginWorkbenchDrag(transfer, { kind: "tab", tabId: "page:team", title: "团队协作" });
    dispatchDrag(pane2ComposerSurface, "dragover", { clientX: 600, clientY: 530 }, transfer);
    expect(pane2.querySelector<HTMLElement>(".workbench-split-drop-preview")?.dataset.dropZone).toBe("bottom");

    // Dropping s3 onto Pane 2's bottom splits vertically into [s1 | (s2 / s3)].
    startConversationDrag(transfer, s3);
    dispatchDrag(pane2, "drop", { clientX: 600, clientY: 410 }, transfer);
    await renderGrid();
    expect(totalPaneCount(layout)).toBe(3);
    expect(topEdgePanes(layout)).toHaveLength(2);
    expect(container.querySelectorAll('.workbench-split-pane[data-top-edge="true"] .workbench-split-pane__bar')).toHaveLength(0);
    expect(container.querySelectorAll('.workbench-split-pane[data-top-edge="false"] .workbench-split-pane__bar')).toHaveLength(1);
  });

  it("moves a tab back across titlebars without relying on dragend from the removed element", () => {
    const one = createSinglePaneLayout({ ids: ["chat", "page:settings"], previewId: null }, "chat");
    let layout = splitPane(one, one.focusedPaneId, "right", "page:schedules");
    const container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    const renderBars = () => act(() => root!.render(
      <TooltipProvider>
        {allPanes(layout).map((pane) => (
          <WorkbenchSplitPaneBar
            key={pane.id}
            activeTabId={pane.activeTabId}
            canClosePane canSplitDown canSplitRight
            isFocused={layout.focusedPaneId === pane.id}
            paneId={pane.id}
            paneIndexLabel={pane.id}
            tabs={pane.tabs.ids.map((id) => ({ id, isRunning: false, title: id }))}
            variant="titlebar"
            onCloseOtherTabs={vi.fn()}
            onClosePane={vi.fn()}
            onCloseTab={vi.fn()}
            onDropTabOnBar={(id, tab, from) => { layout = dropTabOnPane(layout, id, "center", tab, from); }}
            onFocusPane={vi.fn()}
            onKeepTab={vi.fn()}
            onMoveTab={vi.fn()}
            onSelectTab={vi.fn()}
            onSplitPane={vi.fn()}
          />
        ))}
      </TooltipProvider>,
    ));
    renderBars();
    const tab = (id: string) => container.querySelector<HTMLElement>(`[data-reorder-tab-id="${id}"]`)!;
    const surface = (index: number) => container.querySelectorAll<HTMLElement>(".workbench-split-pane__tabs-surface")[index]!;
    const move = (id: string, target: Element) => {
      const transfer = createSyntheticDataTransfer();
      dispatchDrag(tab(id), "dragstart", {}, transfer);
      expect(surface(0).dataset.appDragRegion).toBe("false");
      expect(surface(1).dataset.appDragRegion).toBe("false");
      dispatchDrag(target, "dragover", {}, transfer);
      expect(transfer.dropEffect).toBe("move");
      dispatchDrag(target, "drop", {}, transfer);
      renderBars();
      expect(surface(0).dataset.appDragRegion).toBe("true");
      expect(container.querySelectorAll(`[data-reorder-tab-id="${id}"]`)).toHaveLength(1);
      expect(tab(id).dataset.active).toBe("true");
      expect(tab(id).closest<HTMLElement>("[data-pane-id]")?.dataset.paneId).toBe(layout.focusedPaneId);
    };
    move("page:settings", surface(1));
    move("page:schedules", tab("chat"));
    expect(allPanes(layout).map((pane) => pane.tabs.ids)).toEqual([["chat", "page:schedules"], ["page:settings"]]);
    move("page:settings", surface(0));
    expect(totalPaneCount(layout)).toBe(1);
    dispatchDrag(tab("chat"), "dragstart");
    dispatchDrag(tab("chat"), "dragend");
    expect(surface(0).dataset.appDragRegion).toBe("true");
  });

  it("supports continued nested vertical/horizontal splitting, tab-bar drags across panes, and top-edge titlebar groups", async () => {
    const client = new MockAgentClient();
    const s1 = makeSession((await client.createConversation({ projectId: null })).id, "会话一");
    const s2 = makeSession((await client.createConversation({ projectId: null })).id, "会话二");
    const s3 = makeSession((await client.createConversation({ projectId: null })).id, "会话三");
    const s4 = makeSession((await client.createConversation({ projectId: null })).id, "会话四");
    const sessions = [s1, s2, s3, s4];

    // Start in a 3-column horizontal split: [s1 | s2 | s3].
    let layout = applySplitPreset(createSinglePaneLayout({ ids: [s1.id], previewId: null }, s1.id), "cols-3");
    const initialPanes = allPanes(layout);
    layout = dropTabOnPane(layout, initialPanes[1]!.id, "center", s2.id);
    layout = dropTabOnPane(layout, initialPanes[2]!.id, "center", s3.id);

    const buildTabs = (paneId: string) => {
      const pane = allPanes(layout).find((candidate) => candidate.id === paneId);
      if (pane === undefined) return [];
      return pane.tabs.ids.map((id) => ({
        id,
        isRunning: false,
        title: sessions.find((item) => item.id === id)?.title ?? id,
      }));
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const renderGrid = () => renderSplitGridHarness({
      client,
      sessions,
      getLayout: () => layout,
      onDropTab: (paneId, zone, tabId, sourcePaneId) => {
        layout = dropTabOnPane(layout, paneId, zone, tabId, sourcePaneId);
      },
      buildTabs,
    });

    await renderGrid();

    // Split middle column vertically with s4 -> [s1 | (s2 / s4) | s3].
    const pane2El = container.querySelector<HTMLElement>('[data-pane-id="pane-2"]')!;
    vi.spyOn(pane2El, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 0, 250, 600));
    const pane2Composer = pane2El.querySelector<HTMLElement>('.conversation-workspace__composer-surface[data-mention-droppable="true"]')!;
    vi.spyOn(pane2Composer, "getBoundingClientRect").mockReturnValue(new DOMRect(316, 480, 218, 100));

    const transfer = createSyntheticDataTransfer();
    startConversationDrag(transfer, s4);
    dispatchDrag(pane2El, "dragover", { clientX: 425, clientY: 410 }, transfer);
    expect(pane2El.querySelector<HTMLElement>(".workbench-split-drop-preview")?.dataset.dropZone).toBe("bottom");
    dispatchDrag(pane2El, "drop", { clientX: 425, clientY: 410 }, transfer);
    await renderGrid();

    expect(totalPaneCount(layout)).toBe(4);
    expect(topEdgePanes(layout)).toHaveLength(3);
    expect(container.querySelectorAll('.workbench-split-pane[data-top-edge="false"] .workbench-split-pane__bar')).toHaveLength(1);

    // Drag pane-3's sole tab (`sourcePaneId: "pane-3"`) onto pane-4's bottom -> creates 3rd vertical level and closes pane-3!
    const pane4El = container.querySelector<HTMLElement>('[data-pane-id="pane-4"]')!;
    vi.spyOn(pane4El, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 300, 250, 300));
    const pane4Bar = pane4El.querySelector<HTMLElement>(".workbench-split-pane__bar")!;

    startConversationDrag(transfer, s3, "pane-3");
    dispatchDrag(pane4El, "dragover", { clientX: 425, clientY: 540 }, transfer);
    expect(pane4El.querySelector<HTMLElement>(".workbench-split-drop-preview")?.dataset.dropZone).toBe("bottom");

    // Hovering over pane-4's inner pane bar yields to the bar instead of showing split preview.
    dispatchDrag(pane4Bar, "dragover", { clientX: 360, clientY: 312 }, transfer);
    expect(pane4El.querySelector(".workbench-split-drop-preview")).toBeNull();

    dispatchDrag(pane4El, "drop", { clientX: 425, clientY: 540 }, transfer);
    await renderGrid();
    expect(totalPaneCount(layout)).toBe(4);
    expect(container.querySelector('[data-pane-id="pane-3"]')).toBeNull();
    expect(container.querySelectorAll('.workbench-split-pane[data-top-edge="false"] .workbench-split-pane__bar')).toHaveLength(2);

    // Verify top-edge panes mount directly inside AppTitlebar split groups.
    const titlebarHost = document.createElement("div");
    document.body.append(titlebarHost);
    const titlebarRoot = createRoot(titlebarHost);
    await act(async () => {
      titlebarRoot.render(
        <TooltipProvider>
          <AppTitlebar
            agentClient={client}
            contextText=""
            isFilePanelOpen={false}
            isProjectNavigatorOpen={false}
            splitTabs={
              <>
                {topEdgePanes(layout).map((pane, index) => (
                  <div className="app-titlebar__split-group" key={pane.id}>
                    <WorkbenchSplitPaneBar
                      activeTabId={pane.activeTabId}
                      canClosePane
                      canSplitDown
                      canSplitRight
                      isFocused={index === 0}
                      paneId={pane.id}
                      paneIndexLabel={`分屏 ${index + 1}`}
                      tabs={buildTabs(pane.id)}
                      variant="titlebar"
                      onCloseOtherTabs={() => undefined}
                      onClosePane={() => undefined}
                      onCloseTab={() => undefined}
                      onDropTabOnBar={() => undefined}
                      onFocusPane={() => undefined}
                      onKeepTab={() => undefined}
                      onMoveTab={() => undefined}
                      onSelectTab={() => undefined}
                      onSplitPane={() => undefined}
                    />
                  </div>
                ))}
              </>
            }
            onToggleFilePanel={() => undefined}
            onToggleProjectNavigator={() => undefined}
          />
        </TooltipProvider>,
      );
      await flush();
    });
    expect(titlebarHost.querySelector(".app-titlebar__split-groups")).not.toBeNull();
    expect(titlebarHost.querySelectorAll(".app-titlebar__split-group")).toHaveLength(2);
    expect(titlebarHost.querySelectorAll(".app-titlebar .workbench-split-pane__bar--titlebar")).toHaveLength(2);
    act(() => titlebarRoot.unmount());
  });

  it("triggers layout preset callbacks and disables split buttons at MAX_SPLIT_PANES", async () => {
    const onApplyPreset = vi.fn();
    const onSplitFocused = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <SplitLayoutControl
            activePreset="cols-2"
            canSplitDown={false}
            canSplitRight={false}
            paneCount={MAX_SPLIT_PANES}
            rowCount={3}
            onApplyPreset={onApplyPreset}
            onSplitFocused={onSplitFocused}
          />
        </TooltipProvider>,
      );
      await flush();
    });

    const trigger = container.querySelector<HTMLButtonElement>("button[aria-label*='分屏布局']")!;
    expect(trigger.querySelector('[data-slot="split-badge"]')?.textContent).toBe(String(MAX_SPLIT_PANES));
    act(() => trigger.click());

    const grid2x2Button = document.querySelector<HTMLButtonElement>('[data-preset="grid-2x2"]');
    expect(grid2x2Button).not.toBeNull();
    const addDownButton = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((btn) =>
      btn.textContent?.includes("向下新增分屏"),
    );
    expect(addDownButton?.disabled).toBe(true);

    act(() => grid2x2Button?.click());
    expect(onApplyPreset).toHaveBeenCalledWith("grid-2x2");
  });

  it("resizes split columns and rows via DOM flex preview and commits once on release", async () => {
    const client = new MockAgentClient();
    const layout = applySplitPreset(
      createSinglePaneLayout({ ids: ["s1"], previewId: null }, "s1"),
      "grid-2x2",
    );
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind !== "split") return;
    const row0Branch = layout.root.children[0]!;
    const row1Branch = layout.root.children[1]!;
    if (row0Branch.kind !== "split" || row1Branch.kind !== "split") return;
    const row0FirstPane = row0Branch.children[0]!.kind === "pane" ? row0Branch.children[0]!.pane : null;
    const row0SecondPane = row0Branch.children[1]!.kind === "pane" ? row0Branch.children[1]!.pane : null;
    if (row0FirstPane === null || row0SecondPane === null) return;
    layout.focusedPaneId = row0SecondPane.id;

    const sessions = [makeSession("s1", "会话一")];
    const onResizeSplitChildren = vi.fn();
    const resizeEvents: LivePanelResizeDetail[] = [];
    const listener = (event: Event): void => {
      resizeEvents.push((event as CustomEvent<LivePanelResizeDetail>).detail);
    };
    window.addEventListener(LIVE_PANEL_RESIZE_EVENT, listener);

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    try {
      await act(async () => {
        root?.render(
          <LazyMotion features={domMax}>
            <TooltipProvider>
              <MessageViewport />
              <AppTitlebar
                agentClient={client}
                contextText=""
                isFilePanelOpen={false}
                isProjectNavigatorOpen={false}
                splitTabs={(
                  <>
                    {topEdgePanes(layout).map((pane, index) => (
                      <div
                        className="app-titlebar__split-group"
                        data-titlebar-split-pane-id={pane.id}
                        key={pane.id}
                        style={{ flex: `${pane.weight} 1 0px` }}
                      >
                        <WorkbenchSplitPaneBar
                          activeTabId={pane.activeTabId}
                          canClosePane
                          canSplitDown
                          canSplitRight
                          isFocused={index === 0}
                          paneId={pane.id}
                          paneIndexLabel={`分屏 ${index + 1}`}
                          tabs={[]}
                          variant="titlebar"
                          onCloseOtherTabs={() => undefined}
                          onClosePane={() => undefined}
                          onCloseTab={() => undefined}
                          onDropTabOnBar={() => undefined}
                          onFocusPane={() => undefined}
                          onKeepTab={() => undefined}
                          onMoveTab={() => undefined}
                          onSelectTab={() => undefined}
                          onSplitPane={() => undefined}
                        />
                      </div>
                    ))}
                  </>
                )}
                onToggleFilePanel={() => undefined}
                onToggleProjectNavigator={() => undefined}
              />
              <WorkbenchSplitGrid
                activeProject={null}
                activeSession={sessions[0] ?? null}
                agentClient={client}
                agents={[]}
                buildPaneTabs={() => []}
                canAddProjects={false}
                isAddingProject={false}
                isCreatingSession={false}
                isSplitMode
                layout={layout}
                locateTimelineItem={null}
                openTeamChatInstanceIds={[]}
                projects={[]}
                protectedSessionIds={[]}
                sessions={sessions}
                teamInstances={[]}
                onAddProject={() => Promise.resolve(null)}
                onCloseOtherTabsInPane={() => undefined}
                onClosePane={() => undefined}
                onCloseTabInPane={() => undefined}
                onCreateProjectSession={() => undefined}
                onCreateTemporarySession={() => undefined}
                onDropTabOnPane={() => undefined}
                onFocusPane={() => undefined}
                onForkConversation={() => Promise.resolve()}
                onKeepTabInPane={() => undefined}
                onLocateConversationItem={() => undefined}
                onLocateProject={() => undefined}
                onLocateSession={() => undefined}
                onMoveTabInPane={() => undefined}
                onNavigateToTeamConversation={() => undefined}
                onOpenGitReview={() => undefined}
                onOpenProjectFile={() => undefined}
                onOpenTabInPane={() => undefined}
                onOpenTeamConversation={() => undefined}
                onProjectSelected={() => undefined}
                onRefreshSessions={() => Promise.resolve()}
                onResizeSplitChildren={onResizeSplitChildren}
                onSelectTabInPane={() => undefined}
                onSessionSelected={() => undefined}
                onSessionUpdated={() => undefined}
                onSessionViewed={() => undefined}
                onSplitPane={() => undefined}
              />
            </TooltipProvider>
          </LazyMotion>,
        );
        await flush();
      });

      const splitRoot = container.querySelector<HTMLElement>(".workbench-split-root")!;
      const rootBranch = container.querySelector<HTMLElement>(`[data-split-id="${layout.root.kind === "split" ? layout.root.id : ""}"]`)!;
      const rows = container.querySelectorAll<HTMLElement>(".workbench-split-branch--horizontal");
      vi.spyOn(rootBranch, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
      vi.spyOn(rows[0]!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));

      const colDivider = rows[0]!.querySelector<HTMLElement>(".workbench-split-divider--vertical")!;
      const rowDivider = Array.from(rootBranch.children).find((el): el is HTMLElement =>
        el instanceof HTMLElement && el.classList.contains("workbench-split-divider--horizontal"),
      )!;
      for (const divider of [colDivider, rowDivider]) {
        Object.assign(divider, {
          setPointerCapture: vi.fn(),
          hasPointerCapture: vi.fn(() => true),
          releasePointerCapture: vi.fn(),
        });
      }

      const row0Panes = rows[0]!.querySelectorAll<HTMLElement>(".workbench-split-pane");
      const titlebarGroup0 = container.querySelector<HTMLElement>(`[data-titlebar-split-pane-id="${row0FirstPane.id}"]`)!;
      const titlebarGroup1 = container.querySelector<HTMLElement>(`[data-titlebar-split-pane-id="${row0SecondPane.id}"]`)!;

      const pointerEvent = (type: string, coords: { clientX?: number; clientY?: number }): MouseEvent => {
        const event = new MouseEvent(type, { bubbles: true, button: 0, ...coords });
        Object.defineProperty(event, "pointerId", { value: 1 });
        return event;
      };

      // Collapse is reversible, never a request to close the pane or lose its composer.
      const drag = (el: HTMLElement, type: string, x: number, y = 0) => {
        act(() => { (type === "pointerdown" ? el : window).dispatchEvent(pointerEvent(type, { clientX: x, clientY: y })); });
      };
      drag(colDivider, "pointerdown", 400);
      drag(colDivider, "pointermove", 26);
      expect(row0Panes[0]!.style.flex).toBe("0 1 0px");
      expect(row0Panes[1]!.style.flex).toBe("1 1 0px");
      drag(colDivider, "pointermove", 400);
      expect(row0Panes[0]!.style.flex).toBe("0.5 1 0px");
      drag(colDivider, "pointerup", 400);
      expect(colDivider.hasAttribute("data-folded")).toBe(false);

      drag(colDivider, "pointerdown", 400);
      drag(colDivider, "pointermove", 26);
      drag(colDivider, "pointerup", 26);
      expect(row0Panes[0]!.hasAttribute("inert")).toBe(true);
      expect(colDivider.dataset.folded).toBe("first");
      expect(row0Panes[0]!.isConnected).toBe(true);
      expect(rows[1]!.hasAttribute("inert")).toBe(false);
      drag(colDivider, "pointerdown", 0);
      drag(colDivider, "pointerup", 0);
      expect(row0Panes[0]!.style.flex).toBe("0.5 1 0px");
      expect(row0Panes[0]!.hasAttribute("inert")).toBe(false);

      drag(colDivider, "pointerdown", 400);
      drag(colDivider, "pointermove", 798);
      drag(colDivider, "pointercancel", 798);
      expect(row0Panes[1]!.style.flex).toBe("0.5 1 0px");
      expect(colDivider.hasAttribute("data-folded")).toBe(false);

      drag(rowDivider, "pointerdown", 0, 300);
      drag(rowDivider, "pointermove", 0, 590);
      drag(rowDivider, "pointerup", 0, 590);
      expect(rowDivider.dataset.folded).toBe("second");
      expect(rows[0]!.style.flex).toBe("1 1 0px");
      expect(rows[1]!.hasAttribute("inert")).toBe(true);
      act(() => { rowDivider.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(rowDivider.hasAttribute("data-folded")).toBe(false);
      expect(onResizeSplitChildren).not.toHaveBeenCalled();

      act(() => { colDivider.dispatchEvent(pointerEvent("pointerdown", { clientX: 400 })); });
      expect(document.body.dataset.resizingPanel).toBe("true");
      expect(document.body.dataset.resizingAxis).toBe("x");
      expect(splitRoot.dataset.splitResizing).toBe("true");

      act(() => { window.dispatchEvent(pointerEvent("pointermove", { clientX: 520 })); });
      expect(row0Panes[0]!.style.flex).toBe("0.65 1 0px");
      expect(row0Panes[1]!.style.flex).toBe("0.35 1 0px");
      expect(titlebarGroup0.style.flex).toBe("0.65 1 0px");
      expect(titlebarGroup1.style.flex).toBe("0.35 1 0px");
      expect(onResizeSplitChildren).not.toHaveBeenCalled();

      act(() => { window.dispatchEvent(pointerEvent("pointerup", { clientX: 520 })); });
      expect(onResizeSplitChildren).toHaveBeenCalledTimes(1);
      expect(onResizeSplitChildren).toHaveBeenCalledWith(
        row0Branch.id,
        row0FirstPane.id,
        row0SecondPane.id,
        expect.closeTo(0.15, 5),
      );
      expect(document.body.hasAttribute("data-resizing-panel")).toBe(false);
      expect(splitRoot.hasAttribute("data-split-resizing")).toBe(false);
      expect(resizeEvents.some((item) => item.id === "workbench-split-cols" && item.phase === "start")).toBe(true);
      expect(resizeEvents.some((item) => item.id === "workbench-split-cols" && item.phase === "end")).toBe(true);

      act(() => { rowDivider.dispatchEvent(pointerEvent("pointerdown", { clientY: 300 })); });
      expect(document.body.dataset.resizingAxis).toBe("y");
      act(() => { window.dispatchEvent(pointerEvent("pointermove", { clientY: 360 })); });
      expect(rows[0]!.style.flex).toBe("0.6 1 0px");
      expect(rows[1]!.style.flex).toBe("0.4 1 0px");
      expect(onResizeSplitChildren).toHaveBeenCalledTimes(1);

      act(() => { window.dispatchEvent(pointerEvent("pointerup", { clientY: 360 })); });
      expect(onResizeSplitChildren).toHaveBeenCalledTimes(2);
      expect(onResizeSplitChildren).toHaveBeenLastCalledWith(
        layout.root.id,
        row0Branch.id,
        row1Branch.id,
        expect.closeTo(0.1, 5),
      );
      expect(resizeEvents.some((item) => item.id === "workbench-split-rows" && item.phase === "end")).toBe(true);

      const unbalanced = resizeSplitChildren(
        layout,
        row0Branch.id,
        row0FirstPane.id,
        row0SecondPane.id,
        0.2,
      );
      await act(async () => {
        root?.render(
          <LazyMotion features={domMax}>
            <TooltipProvider>
              <MessageViewport />
              <WorkbenchSplitGrid
                activeProject={null}
                activeSession={sessions[0] ?? null}
                agentClient={client}
                agents={[]}
                buildPaneTabs={() => []}
                canAddProjects={false}
                isAddingProject={false}
                isCreatingSession={false}
                isSplitMode
                layout={unbalanced}
                locateTimelineItem={null}
                openTeamChatInstanceIds={[]}
                projects={[]}
                protectedSessionIds={[]}
                sessions={sessions}
                teamInstances={[]}
                onAddProject={() => Promise.resolve(null)}
                onCloseOtherTabsInPane={() => undefined}
                onClosePane={() => undefined}
                onCloseTabInPane={() => undefined}
                onCreateProjectSession={() => undefined}
                onCreateTemporarySession={() => undefined}
                onDropTabOnPane={() => undefined}
                onFocusPane={() => undefined}
                onForkConversation={() => Promise.resolve()}
                onKeepTabInPane={() => undefined}
                onLocateConversationItem={() => undefined}
                onLocateProject={() => undefined}
                onLocateSession={() => undefined}
                onMoveTabInPane={() => undefined}
                onNavigateToTeamConversation={() => undefined}
                onOpenGitReview={() => undefined}
                onOpenProjectFile={() => undefined}
                onOpenTabInPane={() => undefined}
                onOpenTeamConversation={() => undefined}
                onProjectSelected={() => undefined}
                onRefreshSessions={() => Promise.resolve()}
                onResizeSplitChildren={onResizeSplitChildren}
                onSelectTabInPane={() => undefined}
                onSessionSelected={() => undefined}
                onSessionUpdated={() => undefined}
                onSessionViewed={() => undefined}
                onSplitPane={() => undefined}
              />
            </TooltipProvider>
          </LazyMotion>,
        );
        await flush();
      });
      const unbalancedDivider = container.querySelector<HTMLElement>(".workbench-split-divider--vertical")!;
      act(() => { unbalancedDivider.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
      expect(onResizeSplitChildren).toHaveBeenCalledTimes(3);
      expect(onResizeSplitChildren).toHaveBeenLastCalledWith(
        row0Branch.id,
        row0FirstPane.id,
        row0SecondPane.id,
        expect.closeTo(-0.2, 5),
      );
    } finally {
      window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, listener);
    }
  });

  it("computes pixel-aligned top-edge titlebar split group widths and updates them during divider drag", async () => {
    expect(computeTitlebarSplitGroupWidths({
      dividerPositions: [600],
      groupsLeft: 36,
      groupsWidth: 964,
      lastPaneRight: 1200,
    })).toEqual([564, 400]);

    expect(computeTitlebarSplitGroupWidths({
      dividerPositions: [360, 620],
      groupsLeft: 100,
      groupsWidth: 900,
      lastPaneRight: 900,
    })).toEqual([260, 260, 280]);

    expect(computeTitlebarSplitGroupWidths({
      dividerPositions: [40],
      groupsLeft: 0,
      groupsWidth: 400,
      lastPaneRight: 400,
      minGroupWidth: 88,
    })).toEqual([88, 312]);

    const client = new MockAgentClient();
    const layout = applySplitPreset(
      createSinglePaneLayout({ ids: ["s1"], previewId: null }, "s1"),
      "cols-2",
    );
    const sessions = [makeSession("s1", "会话一")];
    const onResizeSplitChildren = vi.fn();
    const topPanes = topEdgePanes(layout);

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const groupsProtoRectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("app-titlebar__split-groups")) return new DOMRect(36, 0, 964, 36);
      if (this.classList.contains("workbench-split-branch--horizontal")) return new DOMRect(0, 36, 1200, 600);
      if (this.classList.contains("workbench-split-pane")) {
        const index = Array.from(this.parentElement?.children ?? []).filter((el) =>
          el.classList.contains("workbench-split-pane"),
        ).indexOf(this);
        return index === 0 ? new DOMRect(0, 36, 599.5, 600) : new DOMRect(600.5, 36, 599.5, 600);
      }
      return new DOMRect(0, 0, 0, 0);
    });

    await act(async () => {
      root?.render(
        <LazyMotion features={domMax}>
          <TooltipProvider>
            <MessageViewport />
            <AppTitlebar
              agentClient={client}
              contextText=""
              isFilePanelOpen={false}
              isProjectNavigatorOpen={false}
              splitTabs={(
                <>
                  {topPanes.map((pane, index) => (
                    <div
                      className="app-titlebar__split-group"
                      data-titlebar-split-pane-id={pane.id}
                      key={pane.id}
                      style={{ flex: `${pane.weight} 1 0px` }}
                    >
                      <WorkbenchSplitPaneBar
                        activeTabId={pane.activeTabId}
                        canClosePane
                        canSplitDown
                        canSplitRight
                        isFocused={index === 0}
                        paneId={pane.id}
                        paneIndexLabel={`分屏 ${index + 1}`}
                        tabs={index === 0 ? [{ id: "s1", isRunning: false, title: "会话一" }] : []}
                        variant="titlebar"
                        onCloseOtherTabs={() => undefined}
                        onClosePane={() => undefined}
                        onCloseTab={() => undefined}
                        onDropTabOnBar={() => undefined}
                        onFocusPane={() => undefined}
                        onKeepTab={() => undefined}
                        onMoveTab={() => undefined}
                        onSelectTab={() => undefined}
                        onSplitPane={() => undefined}
                      />
                    </div>
                  ))}
                </>
              )}
              onToggleFilePanel={() => undefined}
              onToggleProjectNavigator={() => undefined}
            />
            <WorkbenchSplitGrid
              activeProject={null}
              activeSession={sessions[0] ?? null}
              agentClient={client}
              agents={[]}
              buildPaneTabs={() => []}
              canAddProjects={false}
              isAddingProject={false}
              isCreatingSession={false}
              isSplitMode
              layout={layout}
              locateTimelineItem={null}
              openTeamChatInstanceIds={[]}
              projects={[]}
              protectedSessionIds={[]}
              sessions={sessions}
              teamInstances={[]}
              onAddProject={() => Promise.resolve(null)}
              onCloseOtherTabsInPane={() => undefined}
              onClosePane={() => undefined}
              onCloseTabInPane={() => undefined}
              onCreateProjectSession={() => undefined}
              onCreateTemporarySession={() => undefined}
              onDropTabOnPane={() => undefined}
              onFocusPane={() => undefined}
              onForkConversation={() => Promise.resolve()}
              onKeepTabInPane={() => undefined}
              onLocateConversationItem={() => undefined}
              onLocateProject={() => undefined}
              onLocateSession={() => undefined}
              onMoveTabInPane={() => undefined}
              onNavigateToTeamConversation={() => undefined}
              onOpenGitReview={() => undefined}
              onOpenProjectFile={() => undefined}
              onOpenTabInPane={() => undefined}
              onOpenTeamConversation={() => undefined}
              onProjectSelected={() => undefined}
              onRefreshSessions={() => Promise.resolve()}
              onResizeSplitChildren={onResizeSplitChildren}
              onSelectTabInPane={() => undefined}
              onSessionSelected={() => undefined}
              onSessionUpdated={() => undefined}
              onSessionViewed={() => undefined}
              onSplitPane={() => undefined}
            />
          </TooltipProvider>
        </LazyMotion>,
      );
      await flush();
    });

    const titlebarGroup0 = container.querySelector<HTMLElement>(`[data-titlebar-split-pane-id="${topPanes[0]!.id}"]`)!;
    const titlebarGroup1 = container.querySelector<HTMLElement>(`[data-titlebar-split-pane-id="${topPanes[1]!.id}"]`)!;
    expect(titlebarGroup0.dataset.alignedWidth).toBe("true");
    expect(titlebarGroup0.style.getPropertyValue("--titlebar-split-group-width")).toBe("564px");
    expect(titlebarGroup1.style.getPropertyValue("--titlebar-split-group-width")).toBe("400px");

    expect(titlebarGroup0.querySelector('button[aria-label="关闭此分屏"]')).toBeNull();
    expect(titlebarGroup1.querySelector('button[aria-label="关闭此分屏"]')).not.toBeNull();

    const colDivider = container.querySelector<HTMLElement>(".workbench-split-divider--vertical")!;
    Object.assign(colDivider, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    });
    const pointerEvent = (type: string, clientX: number): MouseEvent => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX });
      Object.defineProperty(event, "pointerId", { value: 1 });
      return event;
    };
    act(() => { colDivider.dispatchEvent(pointerEvent("pointerdown", 600)); });
    act(() => { window.dispatchEvent(pointerEvent("pointermove", 720)); });
    expect(titlebarGroup0.style.getPropertyValue("--titlebar-split-group-width")).toBe("683px");
    expect(titlebarGroup1.style.getPropertyValue("--titlebar-split-group-width")).toBe("281px");
    expect(onResizeSplitChildren).not.toHaveBeenCalled();

    act(() => { window.dispatchEvent(pointerEvent("pointerup", 720)); });
    expect(onResizeSplitChildren).toHaveBeenCalledTimes(1);
    groupsProtoRectSpy.mockRestore();
  });
});
