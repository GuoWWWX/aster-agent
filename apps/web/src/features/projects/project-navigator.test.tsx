// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  type ProjectSummary,
  type TeamInstanceView,
} from "@agent/protocol";

import { LazyMotion, domMax } from "motion/react";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { ProjectNavigator } from "./project-navigator.js";
import { PROJECT_ACCENT_PRESETS } from "../../components/layout/project-accent.js";
import { useProjectAccentStore } from "../../components/layout/project-accent-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { createProjectSession, type ProjectSession } from "./sessions/project-session-model.js";
import type { ProjectTreeController } from "./tree/use-project-tree.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = null;
  useProjectAccentStore.getState().resetProjectAccentOverrides();
  document.body.replaceChildren();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("ProjectNavigator", () => {
  it("moves conversations between projects and from all conversations without stripping projects on drop into all conversations", async () => {
    const first = createProject();
    const second = { ...first, id: "00000000-0000-4000-8000-000000000002", name: "Other" };
    const session = createProjectSession(first.id, [], "source-session");
    const onSetSessionProject = vi.fn(() => Promise.resolve(true));
    const tree = { ...createTreeController(first), projects: [first, second] };
    const container = renderNavigator(first, [session], { tree, onSetSessionProject });
    const source = container.querySelector<HTMLElement>('[data-navigator-key="session:source-session"]')!
      .closest<HTMLElement>(".project-navigator__session-shell")!;
    const other = Array.from(container.querySelectorAll<HTMLElement>(".project-navigator__project-row"))
      .find((row) => row.querySelector(".project-navigator__project-button")?.textContent === "Other")!;
    const folderColors = Array.from(container.querySelectorAll<HTMLElement>(".project-navigator__folder-icon"))
      .map((icon) => icon.style.getPropertyValue("--project-folder-accent-start"));
    expect(folderColors[0]).not.toBe(folderColors[1]);
    expect(source.draggable).toBe(true);
    dispatchDrag(source, "dragstart");
    dispatchDrag(other, "dragover");
    await act(async () => { dispatchDrag(other, "drop"); await Promise.resolve(); });
    expect(onSetSessionProject).toHaveBeenCalledWith(session.id, second.id);

    dispatchDrag(source, "dragstart");
    const allSection = container.querySelector<HTMLElement>('.project-navigator__all-conversations')!;
    dispatchDrag(allSection, "dragover");
    await act(async () => { dispatchDrag(allSection, "drop"); await Promise.resolve(); });
    expect(onSetSessionProject).toHaveBeenCalledTimes(1);

    dispatchDrag(source, "dragstart");
    const allHeader = container.querySelector<HTMLElement>('.project-navigator__all-conversations > .project-navigator__project-row')!;
    dispatchDrag(allHeader, "dragover");
    await act(async () => { dispatchDrag(allHeader, "drop"); await Promise.resolve(); });
    expect(onSetSessionProject).toHaveBeenLastCalledWith(session.id, null);
  });

  it("moves a projectless conversation from all conversations into a project", async () => {
    const project = createProject();
    const temporary = createProjectSession(null, [], "temporary-session");
    const onSetSessionProject = vi.fn(() => Promise.resolve(true));
    const container = renderNavigator(project, [temporary], { onSetSessionProject });
    const source = container.querySelector<HTMLElement>('[data-navigator-key="session:temporary-session"]')!
      .closest<HTMLElement>(".project-navigator__session-shell")!;
    const destination = container.querySelector<HTMLElement>(".project-navigator__projects .project-navigator__project-row")!;
    dispatchDrag(source, "dragstart");
    dispatchDrag(destination, "dragover");
    await act(async () => { dispatchDrag(destination, "drop"); await Promise.resolve(); });
    expect(onSetSessionProject).toHaveBeenCalledWith(temporary.id, project.id);
  });

  it("passes the complete project group when sorting conversations while some are hidden", () => {
    const project = createProject();
    const sessions = Array.from({ length: 7 }, (_, index) =>
      createProjectSession(project.id, [], `session-${index}`));
    const onReorderSessions = vi.fn(() => Promise.resolve(true));
    const container = renderNavigator(project, sessions, { onReorderSessions });
    const source = container.querySelector<HTMLElement>('[data-navigator-key="session:session-0"]')!
      .closest<HTMLElement>(".project-navigator__session-shell")!;
    const target = container.querySelector<HTMLElement>('[data-navigator-key="session:session-1"]')!
      .closest<HTMLElement>(".project-navigator__session-shell")!;
    dispatchDrag(source, "dragstart");
    dispatchDrag(target, "dragover");
    dispatchDrag(target, "drop");
    expect(onReorderSessions).toHaveBeenCalledWith([
      "session-1", "session-0", "session-2", "session-3", "session-4", "session-5", "session-6",
    ]);
  });

  it("only toggles the project list when its folder/name row is clicked", () => {
    const project = createProject();
    const session = createProjectSession(project.id, [], "active-session");
    const tree = createTreeController(project);
    const selectProject = vi.spyOn(tree, "selectProject");
    const onSelectSession = vi.fn();
    const container = renderNavigator(project, [session], { tree, onSelectSession });
    const row = container.querySelector<HTMLButtonElement>(".project-navigator__project-button")!;
    act(() => row.click());
    expect(container.querySelector(".project-navigator__project .project-navigator__session")).toBeNull();
    act(() => row.click());
    expect(container.querySelector('.project-navigator__project [data-navigator-key="session:active-session"]')?.getAttribute("data-active")).toBe("true");
    expect(selectProject).not.toHaveBeenCalled();
    expect(onSelectSession).not.toHaveBeenCalled();
  });
  it("doubles the project conversation limit and resets it after collapsing the project", () => {
    const project = createProject();
    const sessions = Array.from({ length: 23 }, (_, index) => ({
      ...createProjectSession(project.id, [], `session-${index}`), title: `对话 ${index}`,
    }));
    const container = renderNavigator(project, sessions, { activeSessionId: null });
    const rows = () => container.querySelectorAll(".project-navigator__project .project-navigator__session");
    const more = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("显示更多"));
    expect(rows()).toHaveLength(5);
    act(() => more()?.click());
    expect(rows()).toHaveLength(10);
    act(() => more()?.click());
    expect(rows()).toHaveLength(20);
    act(() => more()?.click());
    expect(rows()).toHaveLength(23);
    expect(more()).toBeUndefined();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="收起 Demo"]')?.click());
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="展开 Demo"]')?.click());
    expect(rows()).toHaveLength(5);
  });

  it("keeps running and selected conversations visible beyond the default limit", () => {
    const project = createProject();
    const sessions = Array.from({ length: 12 }, (_, index) => ({
      ...createProjectSession(project.id, [], `session-${index}`),
      title: `对话 ${index}`, activeRunId: index >= 5 ? `run-${index}` : null,
    }));
    const container = renderNavigator(project, sessions, { activeSessionId: "session-4" });
    for (let index = 4; index < 12; index++) {
      expect(container.querySelector(`[data-navigator-key="session:session-${index}"]`)).not.toBeNull();
    }
  });

  it("keeps unread conversations visible beyond the default limit", () => {
    const project = createProject();
    const sessions = Array.from({ length: 8 }, (_, index) => ({
      ...createProjectSession(project.id, [], `session-${index}`),
      title: `对话 ${index}`,
      hasUnreadResult: index === 7,
      lastRunStatus: index === 7 ? "completed" as const : null,
    }));
    const container = renderNavigator(project, sessions, { activeSessionId: null });
    expect(container.querySelector('[data-navigator-key="session:session-7"]')).not.toBeNull();
  });
  it("shows the archive shortcut immediately before more and preserves its action", () => {
    const project = createProject();
    const session = createProjectSession(project.id, [], "archive-session");
    const onSetSessionArchived = vi.fn().mockResolvedValue(true);
    const onSelectSession = vi.fn();
    const container = renderNavigator(project, [session], { onSetSessionArchived, onSelectSession });
    const more = container.querySelector(`[aria-label="更多 ${session.title}"]`)!;
    const archive = more.previousElementSibling as HTMLButtonElement;
    expect(archive.getAttribute("aria-label")).toBe(`归档 ${session.title}`);
    expect(archive.disabled).toBe(false);
    act(() => archive.click());
    expect(onSetSessionArchived).toHaveBeenCalledWith(session.id, true);
    expect(onSelectSession).not.toHaveBeenCalled();
  });
  it("opens the target project directory and displays a dismissible failure", async () => {
    const project = createProject();
    const onOpenProjectDirectory = vi.fn().mockRejectedValue(new Error("missing"));
    const container = renderNavigator(project, [], { onOpenProjectDirectory });
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="更多 Demo"]')?.click());
    await act(async () => {
      Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
        .find((button) => button.textContent === "在资源管理器打开")?.click();
      await Promise.resolve();
    });
    expect(onOpenProjectDirectory).toHaveBeenCalledWith(project.id);
    expect(document.querySelector('[data-slot="app-message"]')?.textContent).toContain("无法打开项目目录");
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="关闭通知"]')?.click();
      const deadline = Date.now() + 800;
      while (Date.now() < deadline && document.querySelector('[data-slot="app-message"]') !== null) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    });
    expect(document.querySelector('[data-slot="app-message"]')).toBeNull();
  });
  it("groups project actions in the rightmost menu and copies the root path", async () => {
    const project = createProject();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const browserWriteText = vi.fn().mockRejectedValue(new Error("Write permission denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: browserWriteText } });
    const container = renderNavigator(project, [], { onCopyText: writeText });
    const actions = container.querySelector('[aria-label="更多 Demo"]')!.parentElement!;
    expect(actions.lastElementChild?.getAttribute("aria-label")).toBe("更多 Demo");
    expect(container.querySelector('[aria-label="在 Demo 中创建团队"]')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="更多 Demo"]')?.click());
    const menu = document.querySelector('[role="menu"]')!;
    for (const label of ["创建团队", "重命名", "复制项目路径", "在资源管理器打开", "移除项目"]) {
      expect(menu.textContent).toContain(label);
    }
    await act(async () => {
      Array.from(menu.querySelectorAll("button")).find((b) => b.textContent === "复制项目路径")?.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(project.rootPath);
    expect(browserWriteText).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("opens the custom HSV + base color board to the right of the project menu", async () => {
    const openSpy = vi.fn().mockResolvedValue({ sRGBHex: "#33cc99" });
    class MockEyeDropper {
      open = openSpy;
    }
    vi.stubGlobal("EyeDropper", MockEyeDropper);

    const project = createProject();
    const container = renderNavigator(project, []);
    const folderIcon = container.querySelector<HTMLElement>(".project-navigator__folder-icon")!;
    const initialStart = folderIcon.style.getPropertyValue("--project-folder-accent-start");
    const badgeMark = folderIcon.querySelector<SVGElement>(
      '.project-navigator__folder-badge [data-project-accent-mark="true"]',
    );
    expect(badgeMark).not.toBeNull();
    expect(badgeMark?.querySelectorAll("rect")).toHaveLength(4);

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="更多 Demo"]')?.click());
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.textContent).toContain("项目颜色");
    expect(menu.querySelector('[data-project-color-board="true"]')).toBeNull();

    const submenuTrigger = menu.querySelector<HTMLButtonElement>(
      ".project-navigator__color-submenu-trigger",
    )!;
    act(() => {
      submenuTrigger.click();
    });

    const board = document.querySelector<HTMLElement>('[data-project-color-board="true"]')!;
    expect(board).not.toBeNull();
    expect(board.querySelector('[aria-label="饱和度与明度"]')).not.toBeNull();
    expect(board.querySelector('[aria-label="色相"]')).not.toBeNull();
    expect(board.querySelectorAll(".project-color-board__swatch")).toHaveLength(16);

    const preset = PROJECT_ACCENT_PRESETS[1]!;
    const presetButton = board.querySelector<HTMLButtonElement>(
      `[aria-label="设为${preset.label}"]`,
    )!;
    act(() => {
      presetButton.click();
    });

    expect(folderIcon.style.getPropertyValue("--project-folder-accent-start")).toBe(preset.start);
    expect(useProjectAccentStore.getState().overrides[project.id]).toBe(preset.start);
    expect(window.localStorage.getItem("agent-workbench.project-accent-overrides.v1")).toContain(
      preset.start,
    );

    const hexInput = board.querySelector<HTMLInputElement>(
      '[aria-label="自定义十六进制色值"]',
    )!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        hexInput,
        "#11aa88",
      );
      hexInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(hexInput.value).toBe("11AA88");
    expect(folderIcon.style.getPropertyValue("--project-folder-accent-start")).toBe("#11aa88");
    expect(useProjectAccentStore.getState().overrides[project.id]).toBe("#11aa88");

    const eyedropperButton = board.querySelector<HTMLButtonElement>(
      '[aria-label="吸取屏幕颜色"]',
    )!;
    expect(eyedropperButton.disabled).toBe(false);
    await act(async () => {
      eyedropperButton.click();
      await Promise.resolve();
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(folderIcon.style.getPropertyValue("--project-folder-accent-start")).toBe("#33cc99");
    expect(useProjectAccentStore.getState().overrides[project.id]).toBe("#33cc99");

    const resetButton = board.querySelector<HTMLButtonElement>(".project-color-board__reset")!;
    expect(resetButton.textContent).toBe("恢复自动");
    act(() => {
      resetButton.click();
    });
    expect(folderIcon.style.getPropertyValue("--project-folder-accent-start")).toBe(initialStart);
    expect(useProjectAccentStore.getState().overrides[project.id]).toBeUndefined();
  });

  it("omits conversation team creation from session menu while keeping project team creation", () => {
    const project = createProject();
    const session = createProjectSession(project.id, [], "menu-session");
    const container = renderNavigator(project, [session]);
    act(() => container.querySelector<HTMLButtonElement>(`[aria-label="更多 ${session.title}"]`)?.click());
    const menu = document.querySelector('[role="menu"]')!;
    for (const label of ["重命名", "置顶", "归档", "删除对话"]) expect(menu.textContent).toContain(label);
    expect(menu.textContent).not.toContain("创建团队");
    const more = container.querySelector(`[aria-label="更多 ${session.title}"]`)!;
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.closest(".project-navigator__session-shell")?.getAttribute("data-menu-open")).toBe("true");

    act(() => container.querySelector<HTMLButtonElement>(`[aria-label="更多 ${project.name}"]`)?.click());
    const projectMenu = document.querySelector('[role="menu"]')!;
    expect(projectMenu.textContent).toContain("创建团队");
    act(() => Array.from(projectMenu.querySelectorAll("button")).find((b) => b.textContent === "创建团队")?.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("创建项目团队");
  });
  it("defaults the all conversations group to expanded and shows conversations across projects", () => {
    const project = createProject();
    const projectSession = createProjectSession(project.id, [], "project-conversation");
    const temporarySession = createProjectSession(null, [], "temporary-conversation");
    const container = renderNavigator(project, [projectSession, temporarySession]);

    expect(container.querySelector('button[aria-label="收起 所有对话"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="展开 临时"]')).toBeNull();
    const allSection = container.querySelector<HTMLElement>('.project-navigator__all-conversations')!;
    expect(allSection.querySelector(`[data-navigator-key="session:${projectSession.id}"]`)).not.toBeNull();
    expect(allSection.querySelector(`[data-navigator-key="session:${temporarySession.id}"]`)).not.toBeNull();
  });

  it("restores group and project disclosure after the navigator remounts", () => {
    const project = createProject();
    const projectSession = createProjectSession(project.id, [], "project-conversation");
    const temporarySession = createProjectSession(null, [], "temporary-conversation");
    let container = renderNavigator(project, [projectSession, temporarySession]);

    const collapseAll = container.querySelector<HTMLButtonElement>(
      'button[aria-label="全部收起项目与对话"]',
    );
    act(() => collapseAll?.click());

    expect(container.querySelector('button[aria-label="展开 项目"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="展开 团队"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="展开 所有对话"]')).not.toBeNull();

    act(() => root?.unmount());
    root = null;
    container.remove();
    container = renderNavigator(project, [projectSession, temporarySession]);

    expect(container.querySelector('button[aria-label="展开 项目"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="展开 团队"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="展开 所有对话"]')).not.toBeNull();

    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="展开 项目"]')?.click());
    expect(container.querySelector(`button[aria-label="展开 ${project.name}"]`)).not.toBeNull();
  });

  it("keeps Subagents out of the conversation tree while retaining conversation teams", () => {
    const project = createProject();
    const parent: ProjectSession = {
      ...createProjectSession(project.id, [], "parent-conversation"),
      title: "父对话",
    };
    const child: ProjectSession = {
      ...createProjectSession(project.id, [parent], "child-agent"),
      agentId: "explorer",
      parentConversationId: parent.id,
      threadKind: "subagent",
      title: "子智能体",
    };
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0]!;
    const teamInstance: TeamInstanceView = {
      createdAt: "2026-09-03T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000002",
      isArchived: false,
      name: "对话团队",
      projectId: project.id,
      rootConversationId: null,
      scope: "conversation",
      sourceConversationId: parent.id,
      teamId: team.id,
      updatedAt: "2026-09-03T00:00:00.000Z",
    };
    const onSetTeamInstanceArchived = vi.fn(() => Promise.resolve(true));
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => root?.render(
      <TooltipProvider>
        <ProjectNavigator
          activeSessionId={parent.id}
          agents={DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents}
          isCreatingSession={false}
          isLoadingSessions={false}
          locateRequest={null}
          operationError={null}
          sessions={[parent, child]}
          teamInstances={[teamInstance]}
          teams={[team]}
          teamWorkItems={[]}
          tree={createTreeController(project)}
         onClearOperationError={() => undefined}
          onCopyText={() => Promise.resolve()}
          onCreateProjectSession={() => undefined}
          onCreateTeamInstance={() => Promise.resolve(true)}
          onCreateTemporarySession={() => undefined}
          onDeleteSession={() => Promise.resolve(true)}
          onDeleteTeamInstance={() => Promise.resolve(true)}
          onOpenTeamMember={() => undefined}
          onRemoveProject={() => Promise.resolve(true)}
          onRenameProject={() => Promise.resolve(true)}
          onRenameSession={() => Promise.resolve(true)}
          onRenameTeamInstance={() => Promise.resolve(true)}
          onReorderSessions={() => Promise.resolve(true)}
          onSetSessionProject={() => Promise.resolve(true)}
          onReorderTeamInstances={() => Promise.resolve(true)}
          onSelectSession={() => undefined}
          onSetSessionArchived={() => Promise.resolve(true)}
          onSetSessionPinned={() => Promise.resolve(true)}
          onSetTeamInstanceArchived={onSetTeamInstanceArchived}
        />
      </TooltipProvider>,
    ));

    const expandButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="展开 父对话 的对话团队"]',
    );
    act(() => expandButton?.click());

    const archiveTeamButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="归档团队 对话团队"]',
    );
    expect(container.querySelector(`[data-navigator-key="session:${child.id}"]`)).toBeNull();
    expect(container.textContent).not.toContain("子智能体");
    expect(archiveTeamButton).not.toBeNull();
    const chatButton = container.querySelector<HTMLButtonElement>(".project-navigator__team-instance-session");
    expect(chatButton).not.toBeNull();
    expect(container.querySelector('button[aria-label="给团队 对话团队 发任务"]')).toBeNull();
    const boardTarget = useWorkbenchUiStore.getState().teamWorkspaceTarget;
    act(() => chatButton?.click());
    expect(useWorkbenchUiStore.getState()).toMatchObject({ activeActivity: "conversations", teamChatTarget: { instanceId: teamInstance.id }, teamWorkspaceTarget: boardTarget });
    const memberToggle = container.querySelector<HTMLButtonElement>(".project-navigator__team-instance-session")!
      .closest(".project-navigator__session-branch-row")!.querySelector<HTMLButtonElement>(".project-navigator__session-toggle")!;
    expect(memberToggle.getAttribute("aria-expanded")).toBe("false");
    useWorkbenchUiStore.getState().closeTeamChat();
    act(() => memberToggle.click());
    expect(memberToggle.getAttribute("aria-expanded")).toBe("true");
    expect(useWorkbenchUiStore.getState().teamChatTarget).toBeNull();
    act(() => chatButton?.click());
    expect(memberToggle.getAttribute("aria-expanded")).toBe("true");
    expect(useWorkbenchUiStore.getState().teamChatTarget).toEqual({ instanceId: teamInstance.id });
    useWorkbenchUiStore.getState().closeTeamChat();

    act(() => archiveTeamButton?.click());

    expect(onSetTeamInstanceArchived).toHaveBeenCalledWith(teamInstance.id, true);
  });

  it("renders side conversations nested under their parent, auto-expands on creation, supports search and click focusing", async () => {
    const project = createProject();
    const parent: ProjectSession = {
      ...createProjectSession(project.id, [], "parent-conv"),
      title: "架构重构主对话",
    };
    const onSelectSideSession = vi.fn();
    const tree = createTreeController(project);
    const renderArgs = (
      sessions: ProjectSession[],
      activeSideSessionId: string | null = null,
      activeMainSessionId: string = parent.id,
    ) => (
      <TooltipProvider>
        <ProjectNavigator
          activeSessionId={activeMainSessionId}
          activeSideSessionId={activeSideSessionId}
          agents={DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents}
          isCreatingSession={false}
          isLoadingSessions={false}
          locateRequest={null}
          operationError={null}
          sessions={sessions}
          teamInstances={[]}
          teams={DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams}
          teamWorkItems={[]}
          tree={tree}
          onClearOperationError={() => undefined}
          onCopyText={() => Promise.resolve()}
          onCreateProjectSession={() => undefined}
          onCreateTeamInstance={() => Promise.resolve(true)}
          onCreateTemporarySession={() => undefined}
          onDeleteSession={() => Promise.resolve(true)}
          onDeleteTeamInstance={() => Promise.resolve(true)}
          onOpenTeamMember={() => undefined}
          onRemoveProject={() => Promise.resolve(true)}
          onRenameProject={() => Promise.resolve(true)}
          onRenameSession={() => Promise.resolve(true)}
          onRenameTeamInstance={() => Promise.resolve(true)}
          onReorderSessions={() => Promise.resolve(true)}
          onSetSessionProject={() => Promise.resolve(true)}
          onReorderTeamInstances={() => Promise.resolve(true)}
          onSelectSession={() => undefined}
          onSelectSideSession={onSelectSideSession}
          onSetSessionArchived={() => Promise.resolve(true)}
          onSetSessionPinned={() => Promise.resolve(true)}
          onSetTeamInstanceArchived={() => Promise.resolve(true)}
        />
      </TooltipProvider>
    );

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root?.render(renderArgs([parent])); await Promise.resolve(); });
    expect(container.querySelector('[data-side-conversation="true"]')).toBeNull();

    const sideChat: ProjectSession = {
      ...createProjectSession(project.id, [parent], "side-chat-1"),
      parentConversationId: parent.id,
      title: "侧边对比分析",
    };
    await act(async () => { root?.render(renderArgs([parent, sideChat], sideChat.id)); await Promise.resolve(); });

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="收起 架构重构主对话 的子对话"]');
    expect(toggle).not.toBeNull();
    const sideRow = container.querySelector<HTMLButtonElement>(`[data-navigator-key="session:${sideChat.id}"]`)!;
    expect(sideRow).not.toBeNull();
    expect(sideRow.dataset.sideConversation).toBe("true");
    expect(sideRow.dataset.active).toBe("true");
    expect(sideRow.querySelector(".lucide-message-square-text")).not.toBeNull();

    const branch = sideRow.closest(".project-navigator__session-branch")!;
    expect(branch.querySelector(`[data-navigator-key="session:${parent.id}"]`)).not.toBeNull();

    act(() => { sideRow.click(); });
    expect(onSelectSideSession).toHaveBeenCalledWith(sideChat);

    act(() => { sideRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 24, clientY: 24 })); });
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.textContent).toContain("重命名");
    expect(menu.textContent).toContain("归档");
    expect(menu.textContent).toContain("删除对话");
    expect(menu.textContent).not.toContain("置顶");
    expect(menu.textContent).not.toContain("创建团队");

    act(() => { toggle?.click(); });
    expect(container.querySelector(`[data-navigator-key="session:${sideChat.id}"]`)).toBeNull();

    const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="搜索项目、团队或对话"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(searchInput, "对比分析");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector(`[data-navigator-key="session:${parent.id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-navigator-key="session:${sideChat.id}"]`)).not.toBeNull();

    await act(async () => { root?.render(renderArgs([parent, sideChat], null, sideChat.id)); await Promise.resolve(); });
    const mainActiveSideRow = container.querySelector<HTMLButtonElement>(`[data-navigator-key="session:${sideChat.id}"]`)!;
    expect(mainActiveSideRow.dataset.active).toBe("true");
    expect(mainActiveSideRow.dataset.mainActive).toBe("true");
  });

  it("renders CollapsibleSection panels and preserves rotating single-chevron toggles across expand and collapse", () => {
    const project = createProject();
    const parent: ProjectSession = {
      ...createProjectSession(project.id, [], "parent-conv"),
      title: "父对话",
    };
    const side: ProjectSession = {
      ...createProjectSession(project.id, [parent], "side-conv"),
      parentConversationId: parent.id,
      title: "侧边分支",
    };
    const container = renderNavigator(project, [parent, side]);

    const groupToggle = container.querySelector<HTMLButtonElement>(".project-navigator__group-button")!;
    const groupChevron = groupToggle.querySelector(".project-navigator__group-chevron")!;
    expect(groupToggle.getAttribute("aria-expanded")).toBe("true");
    expect(groupChevron.classList.contains("lucide-chevron-right")).toBe(true);

    const projectToggle = container.querySelector<HTMLButtonElement>(".project-navigator__project-toggle")!;
    const projectChevron = projectToggle.querySelector("svg")!;
    expect(projectToggle.getAttribute("aria-expanded")).toBe("true");
    expect(projectChevron.classList.contains("lucide-chevron-right")).toBe(true);
    expect(
      container.querySelector('.project-navigator__project > [data-ui-collapsible] > [data-ui-collapsible-panel]'),
    ).not.toBeNull();

    const sessionToggle = container.querySelector<HTMLButtonElement>(".project-navigator__session-toggle")!;
    const sessionChevron = sessionToggle.querySelector("svg")!;
    expect(sessionToggle.getAttribute("aria-expanded")).toBe("false");
    expect(sessionChevron.classList.contains("lucide-chevron-right")).toBe(true);
    expect(
      container.querySelector('.project-navigator__session-branch > [data-ui-collapsible] > [data-ui-collapsible-panel]'),
    ).toBeNull();

    act(() => {
      sessionToggle.click();
    });
    expect(sessionToggle.getAttribute("aria-expanded")).toBe("true");
    expect(sessionToggle.querySelector("svg")).toBe(sessionChevron);
    expect(
      container.querySelector('.project-navigator__session-branch > [data-ui-collapsible] > [data-ui-collapsible-panel]'),
    ).not.toBeNull();

    act(() => {
      sessionToggle.click();
    });
    expect(sessionToggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      container.querySelector('.project-navigator__session-branch > [data-ui-collapsible] > [data-ui-collapsible-panel]'),
    ).toBeNull();

    act(() => {
      projectToggle.click();
    });
    expect(projectToggle.getAttribute("aria-expanded")).toBe("false");
    expect(projectToggle.querySelector("svg")).toBe(projectChevron);
    expect(
      container.querySelector('.project-navigator__project > [data-ui-collapsible] > [data-ui-collapsible-panel]'),
    ).toBeNull();
  });

  it("places the full-width new chat button at the top and puts global search in the icon toolbar", () => {
    const project = createProject();
    const session = createProjectSession(project.id, [], "top-toolbar-session");
    const onCreateProjectSession = vi.fn();
    const onOpenGlobalSearch = vi.fn();
    const container = renderNavigator(project, [session], {
      onCreateProjectSession,
      onOpenGlobalSearch,
    });

    const header = container.querySelector<HTMLElement>(".project-navigator__top")!;
    const buttons = Array.from(header.querySelectorAll<HTMLButtonElement>("button"));
    const newChatButton = header.querySelector<HTMLButtonElement>("button.project-navigator__new-chat")!;
    expect(newChatButton).not.toBeNull();
    expect(buttons[0]).toBe(newChatButton);
    expect(newChatButton.textContent).toContain("新建对话");
    expect(newChatButton.className).not.toContain("var(--app-accent)");
    expect(newChatButton.querySelector(".project-navigator__new-chat-icon")).not.toBeNull();
    expect(newChatButton.querySelector(".project-navigator__new-chat-box")).not.toBeNull();
    expect(newChatButton.querySelector(".project-navigator__new-chat-pen")).not.toBeNull();
    act(() => {
      newChatButton.click();
    });
    expect(onCreateProjectSession).toHaveBeenCalledWith(project.id);

    const toolbar = header.querySelector<HTMLElement>(".project-navigator__toolbar")!;
    const searchRow = header.querySelector<HTMLElement>(".project-navigator__search")!;
    const globalSearchButton = toolbar.querySelector<HTMLButtonElement>('button[aria-label="搜索所有对话"]')!;
    expect(globalSearchButton).not.toBeNull();
    expect(searchRow.querySelector('button[aria-label="搜索所有对话"]')).toBeNull();
    expect(toolbar.querySelector('button[aria-label="打开或添加项目"]')).not.toBeNull();
    expect(toolbar.querySelector('button[aria-label^="排序："]')).not.toBeNull();
    expect(toolbar.querySelector('button[aria-label$="项目与对话"]')).not.toBeNull();

    act(() => {
      globalSearchButton.click();
    });
    expect(onOpenGlobalSearch).toHaveBeenCalledTimes(1);
  });

  it("sorts all conversations by most recent activity including side conversations and preloads one small batch per frame before the bottom", () => {
    vi.useFakeTimers();
    try {
      const project = createProject();
      const baseTime = Date.UTC(2026, 11, 5, 12, 0, 0);
      const sessions: ProjectSession[] = Array.from({ length: 40 }, (_, index) => ({
        ...createProjectSession(index % 2 === 0 ? project.id : null, [], `conv-${index}`),
        isPinned: index === 5,
        title: `对话项 ${index}`,
        updatedAt: new Date(baseTime + index * 1000).toISOString(),
      }));
      // Give conv-1 an older parent timestamp but a brand-new side conversation timestamp so it bubbles to #1.
      sessions[1] = {
        ...sessions[1]!,
        updatedAt: new Date(baseTime - 10_000).toISOString(),
      };
      const sideLatest: ProjectSession = {
        ...createProjectSession(null, [], "conv-1-side"),
        parentConversationId: "conv-1",
        title: "最新侧边",
        updatedAt: new Date(baseTime + 999_000).toISOString(),
      };

      const container = renderNavigator(project, [...sessions, sideLatest]);
      const allSection = container.querySelector<HTMLElement>(".project-navigator__all-conversations")!;
      const body = container.querySelector<HTMLElement>(".project-navigator__body")!;
      const renderedRows = () =>
        Array.from(allSection.querySelectorAll<HTMLButtonElement>('.project-navigator__session:not([data-side-conversation="true"])'));

      expect(container.querySelector('[aria-label="临时对话"]')).toBeNull();
      expect(renderedRows()).toHaveLength(15);
      expect(renderedRows()[0]!.dataset.navigatorKey).toBe("session:conv-1");
      expect(renderedRows()[1]!.dataset.navigatorKey).toBe("session:conv-39");
      expect(allSection.querySelector(".project-navigator__load-more")?.textContent).toContain("15 / 40");

      // Schedule well before the old 48px threshold. One burst is one small commit.
      Object.defineProperty(body, "clientHeight", { configurable: true, value: 300 });
      Object.defineProperty(body, "scrollHeight", { configurable: true, value: 600 });
      body.scrollTop = 40;
      act(() => {
        for (let i = 0; i < 12; i++) body.dispatchEvent(new Event("scroll"));
      });
      expect(renderedRows()).toHaveLength(15);
      act(() => { vi.advanceTimersToNextFrame(); });
      expect(renderedRows()).toHaveLength(19);
      expect(allSection.querySelector(".project-navigator__load-more")?.textContent).toContain("19 / 40");

      // A second frame can continue immediately, without waiting for a cooldown.
      body.scrollTop = 150;
      act(() => {
        body.dispatchEvent(new Event("scroll"));
        vi.advanceTimersToNextFrame();
      });
      expect(renderedRows()).toHaveLength(23);
      Object.defineProperty(body, "scrollHeight", { configurable: true, value: 1400 });
      act(() => {
        body.dispatchEvent(new Event("scroll"));
        vi.advanceTimersToNextFrame();
      });
      expect(renderedRows()).toHaveLength(23);

      // Manual pagination still works when the user clicks the button.
      const more = allSection.querySelector<HTMLButtonElement>(".project-navigator__load-more")!;
      act(() => more.click());
      expect(renderedRows()).toHaveLength(38);
      act(() => more.click());
      expect(renderedRows()).toHaveLength(40);
      expect(allSection.querySelector(".project-navigator__load-more")).toBeNull();

      // Collapsing and re-expanding resets progressive batch count back to 15.
      act(() => {
        allSection.querySelector<HTMLButtonElement>('button[aria-label="收起 所有对话"]')?.click();
      });
      act(() => {
        allSection.querySelector<HTMLButtonElement>('button[aria-label="展开 所有对话"]')?.click();
      });
      expect(renderedRows()).toHaveLength(15);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preloads from the last button after layout without measuring the list on scroll", () => {
    const sizes: Array<(height: number) => void> = [];
    const intersections: Array<{ options?: IntersectionObserverInit; notify: (visible: boolean) => void }> = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(element: Element) {
        if (!element.classList.contains("project-navigator__body")) return;
        sizes.push((height) => this.callback([{ target: element, contentRect: { height } } as ResizeObserverEntry],
          this));
      }
      disconnect() {}
      unobserve() {}
    });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback, private options: IntersectionObserverInit) {}
      observe(element: Element) {
        if (!element.classList.contains("project-navigator__load-more")) return;
        intersections.push({
          options: this.options,
          notify: (visible) => this.callback([{ target: element, isIntersecting: visible } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver),
        });
      }
      disconnect() {}
      unobserve() {}
    });
    vi.useFakeTimers();
    try {
      const sessions = Array.from({ length: 40 }, (_, i) => createProjectSession(null, [], `session-${i}`));
      const host = renderNavigator(createProject(), sessions);
      const body = host.querySelector<HTMLElement>(".project-navigator__body")!;
      const more = host.querySelector<HTMLButtonElement>(".project-navigator__load-more")!;
      const measure = vi.fn(() => 800);
      Object.defineProperty(body, "scrollHeight", { configurable: true, get: measure });
      act(() => { sizes.forEach(notify => notify(480)); });
      const first = intersections.at(-1)!;
      expect(first.options?.root).toBe(body);
      expect(first.options?.rootMargin).toBe("0px 0px 480px");
      act(() => {
        body.dispatchEvent(new Event("scroll"));
        vi.advanceTimersToNextFrame();
        first.notify(false);
      });
      expect(measure).not.toHaveBeenCalled();
      expect(more.textContent).toContain("15 / 40");
      act(() => first.notify(true));
      expect(more.textContent).toContain("19 / 40");
      act(() => first.notify(true));
      expect(more.textContent).toContain("19 / 40");
      act(() => { sizes.forEach(notify => notify(640)); });
      const next = intersections.at(-1)!;
      expect(next.options?.rootMargin).toBe("0px 0px 640px");
      act(() => next.notify(true));
      expect(more.textContent).toContain("23 / 40");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fills a short panel without wheel input and releases distant blocks without losing focus or height", () => {
    const observers = new Map<Element, (visible: boolean) => void>();
    const margins = new Map<Element, string>();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: IntersectionObserverCallback, private options: IntersectionObserverInit) {}
      observe(element: Element) {
        margins.set(element, this.options.rootMargin ?? "");
        observers.set(element, (visible) => this.callback([{ isIntersecting: visible, boundingClientRect: { height: 223 } } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
      }
      disconnect() {}
      unobserve() {}
    });
    vi.useFakeTimers();
    try {
      const sessions = Array.from({ length: 50 }, (_, index) =>
        createProjectSession(null, [], `session-${index}`));
      const host = renderNavigator(createProject(), sessions);
      const body = host.querySelector<HTMLElement>(".project-navigator__body")!;
      const all = host.querySelector<HTMLElement>(".project-navigator__all-conversations")!;
      const buttons = () => all.querySelectorAll<HTMLButtonElement>(".project-navigator__session");
      Object.defineProperty(body, "clientHeight", { configurable: true, value: 800 });
      Object.defineProperty(body, "scrollHeight", { configurable: true, value: 800 });
      act(() => { vi.advanceTimersToNextFrame(); });
      expect(buttons()).toHaveLength(19);
      const first = buttons()[0]!;
      const block = [...observers.keys()].find((element) => element.contains(first)) as HTMLElement;
      const intersect = observers.get(block)!;
      const retainedDistance = parseInt(margins.get(block)!, 10);
      act(() => first.focus());
      act(() => intersect(false));
      expect(first.isConnected).toBe(true);
      act(() => first.blur());
      act(() => intersect(false));
      expect(buttons()).toHaveLength(11);
      expect(block.style.height).toBe("223px");
      expect(parseInt(margins.get(block)!, 10)).toBeLessThan(retainedDistance);
      // A late notification from the detached observer must not remount the block.
      act(() => intersect(true));
      expect(buttons()).toHaveLength(11);
      act(() => observers.get(block)!(true));
      expect(buttons()).toHaveLength(19);
      expect(buttons()[0]!.dataset.navigatorKey).toBe(first.dataset.navigatorKey);
      expect(block.style.height).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides the active sliding indicator immediately when collapsing a project whose active session remains warm-mounted", () => {
    const originalGetAnimationsDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "getAnimations",
    );
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [],
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    const offsetWidthSpy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
    const offsetHeightSpy = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(30);
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("project-navigator__body")) {
        return { bottom: 400, height: 400, left: 0, right: 240, top: 0, width: 240, x: 0, y: 0 } as DOMRect;
      }
      if (this.getAttribute("data-navigator-key") === "session:active-design-session") {
        return { bottom: 96, height: 30, left: 8, right: 188, top: 66, width: 180, x: 8, y: 66 } as DOMRect;
      }
      return { bottom: 160, height: 30, left: 8, right: 188, top: 130, width: 180, x: 8, y: 130 } as DOMRect;
    });

    try {
      const designProject: ProjectSummary = {
        ...createProject(),
        id: "00000000-0000-4000-8000-000000000011",
        name: "design-assets",
      };
      const demoProject: ProjectSummary = {
        ...createProject(),
        id: "00000000-0000-4000-8000-000000000012",
        name: "Demo",
      };
      const activeDesignSession: ProjectSession = {
        ...createProjectSession(designProject.id, [], "active-design-session"),
        title: "项目开发启动与构建规则总结",
      };
      const secondDesignSession: ProjectSession = {
        ...createProjectSession(designProject.id, [], "second-design-session"),
        title: "其他对话",
      };
      const demoSession: ProjectSession = {
        ...createProjectSession(demoProject.id, [], "demo-session"),
        title: "打招呼",
      };
      const tree = {
        ...createTreeController(designProject),
        projects: [designProject, demoProject],
      };

      const container = renderNavigator(
        designProject,
        [activeDesignSession, secondDesignSession, demoSession],
        {
          activeSessionId: activeDesignSession.id,
          tree,
        },
      );

      // Collapse "所有对话" so the active session has no visible fallback duplicate row below.
      act(() => {
        container.querySelector<HTMLButtonElement>('button[aria-label="收起 所有对话"]')?.click();
      });

      const body = container.querySelector<HTMLElement>(".project-navigator__body")!;
      expect(container.querySelector('[data-slot="sliding-active-indicator"]')).not.toBeNull();
      expect(body.getAttribute("data-sliding-indicator")).toBe("active");

      // Collapse design-assets while its children remain mounted for collapse transition/warm cache.
      act(() => {
        container.querySelector<HTMLButtonElement>('button[aria-label="收起 design-assets"]')?.click();
      });
      expect(container.querySelector('[data-slot="sliding-active-indicator"]')).toBeNull();
      expect(body.getAttribute("data-sliding-indicator")).toBeNull();

      // Re-expanding restores the indicator cleanly on the active project conversation.
      act(() => {
        container.querySelector<HTMLButtonElement>('button[aria-label="展开 design-assets"]')?.click();
      });
      expect(container.querySelector('[data-slot="sliding-active-indicator"]')).not.toBeNull();
      expect(body.getAttribute("data-sliding-indicator")).toBe("active");
    } finally {
      offsetWidthSpy.mockRestore();
      offsetHeightSpy.mockRestore();
      rectSpy.mockRestore();
      if (originalGetAnimationsDescriptor === undefined) {
        Reflect.deleteProperty(Element.prototype, "getAnimations");
      } else {
        Object.defineProperty(Element.prototype, "getAnimations", originalGetAnimationsDescriptor);
      }
    }
  });

  it("places split actions near the bottom and shows 创建子对话 below 重命名 only on eligible root conversations", () => {
    const project = createProject();
    const rootSession: ProjectSession = {
      ...createProjectSession(project.id, [], "root-session"),
      title: "主对话",
    };
    const childSession: ProjectSession = {
      ...createProjectSession(project.id, [], "child-session"),
      parentConversationId: rootSession.id,
      threadKind: "agent",
      title: "子对话",
    };
    const onCreateSideSession = vi.fn();
    const onOpenSessionInSplit = vi.fn();
    const container = renderNavigator(project, [rootSession, childSession], {
      onCreateSideSession,
      onOpenSessionInSplit,
    });

    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-label="更多 主对话"]')?.click();
    });
    const rootMenu = document.querySelector('[role="menu"]')!;
    const rootLabels = Array.from(rootMenu.querySelectorAll('[role="menuitem"]')).map((item) =>
      item.textContent?.trim(),
    );
    expect(rootLabels).toEqual([
      "重命名",
      "创建子对话",
      "置顶",
      "移动到项目",
      "归档",
      "向右分屏打开",
      "向下分屏打开",
      "删除对话",
    ]);

    const createChildItem = Array.from(rootMenu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.trim() === "创建子对话");
    expect(createChildItem).toBeDefined();
    act(() => {
      createChildItem?.click();
    });
    expect(onCreateSideSession).toHaveBeenCalledWith(rootSession.id);
    expect(document.querySelector('[role="menu"]')).toBeNull();

    // Expand parent conversation in navigator so the child side conversation's context button is mounted.
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="展开 主对话 的子对话"]')?.click();
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-label="更多 子对话"]')?.click();
    });
    const childMenu = document.querySelector('[role="menu"]')!;
    const childLabels = Array.from(childMenu.querySelectorAll('[role="menuitem"]')).map((item) =>
      item.textContent?.trim(),
    );
    expect(childLabels).toEqual([
      "重命名",
      "归档",
      "向右分屏打开",
      "向下分屏打开",
      "删除对话",
    ]);
  });
});

function dispatchDrag(target: HTMLElement, type: string): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    clientX: 0,
    clientY: 0,
    dataTransfer: {
      dropEffect: "move",
      effectAllowed: "move",
      setData: vi.fn(),
      setDragImage: vi.fn(),
    },
  });
  act(() => { target.dispatchEvent(event); });
}

function createTreeController(project: ProjectSummary): ProjectTreeController {
  return {
    activeProject: project,
    allDirectoriesCollapsed: true,
    canAddProjects: true,
    directories: {},
    expandedDirectories: new Set(),
    isAddingProject: false,
    isLoadingProjects: false,
    locatedPath: null,
    locateRequestId: 0,
    operationError: null,
    projects: [project],
    query: "",
    rootDirectoryState: undefined,
    ensureRootLoaded: () => undefined,
    rootEntries: [],
    selectedPath: null,
    addProject: () => Promise.resolve(null),
    pickProjectDirectories: () => Promise.resolve([]),
    createProject: () => Promise.reject(new Error("not implemented")),
    updateProject: () => Promise.reject(new Error("not implemented")),
    clearOperationError: () => undefined,
    collapseAllDirectories: () => undefined,
    createEntry: () => Promise.resolve(null),
    expandAllDirectories: () => undefined,
    locatePath: () => undefined,
    refresh: () => undefined,
    reloadDirectory: () => undefined,
    removeProject: () => Promise.resolve(true),
    renameProject: () => Promise.resolve(true),
    reorderProjects: () => Promise.resolve(true),
    selectPath: () => undefined,
    selectProject: () => undefined,
    setProjectPinned: () => Promise.resolve(true),
    setProjectTeamsInNavigator: () => Promise.resolve(true),
    setQuery: () => undefined,
    toggleDirectory: () => undefined,
  };
}

function createProject(): ProjectSummary {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    isPinned: false,
    name: "Demo",
    rootPath: "D:\\workspace\\demo",
  };
}

function renderNavigator(
  project: ProjectSummary,
  sessions: ProjectSession[],
  overrides: Partial<Parameters<typeof ProjectNavigator>[0]> = {},
): HTMLDivElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(
    <LazyMotion features={domMax}>
      <TooltipProvider>
        <MessageViewport />
        <ProjectNavigator
          activeSessionId={sessions.find((session) => session.projectId === project.id)?.id ?? null}
          agents={DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents}
          isCreatingSession={false}
          isLoadingSessions={false}
          locateRequest={null}
          operationError={null}
          sessions={sessions}
          teamInstances={[]}
          teams={DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams}
          teamWorkItems={[]}
          tree={createTreeController(project)}
         onClearOperationError={() => undefined}
          onCopyText={() => Promise.resolve()}
          onCreateProjectSession={() => undefined}
          onCreateTeamInstance={() => Promise.resolve(true)}
          onCreateTemporarySession={() => undefined}
          onDeleteSession={() => Promise.resolve(true)}
          onDeleteTeamInstance={() => Promise.resolve(true)}
          onOpenTeamMember={() => undefined}
          onRemoveProject={() => Promise.resolve(true)}
          onRenameProject={() => Promise.resolve(true)}
          onRenameSession={() => Promise.resolve(true)}
          onRenameTeamInstance={() => Promise.resolve(true)}
          onReorderSessions={() => Promise.resolve(true)}
          onSetSessionProject={() => Promise.resolve(true)}
          onReorderTeamInstances={() => Promise.resolve(true)}
          onSelectSession={() => undefined}
          onSetSessionArchived={() => Promise.resolve(true)}
          onSetSessionPinned={() => Promise.resolve(true)}
          onSetTeamInstanceArchived={() => Promise.resolve(true)}
          {...overrides}
        />
      </TooltipProvider>
    </LazyMotion>,
  ));
  return container;
}
