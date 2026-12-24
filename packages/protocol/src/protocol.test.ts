import { describe, expect, it } from "vitest";

import {
  AGENT_AVATAR_ICONS,
  capabilitySetSchema,
  agentAvatarIconSchema,
  agentPermissionRuleSchema,
  applicationSettingsSchema,
  applicationStorageLocationSchema,
  approveToolChangeInputSchema,
  browserConfigurationSchema,
  clipboardWriteTextIpcArgumentsSchema,
  contextCompressionConfigurationSchema,
  contextCompressionThresholdSchema,
  conversationContextUsageInputSchema,
  conversationContextUsageSchema,
  conversationAgentMessageItemSchema,
  conversationTaskSchema,
  conversationAttachmentPreviewSchema,
  conversationMessageItemSchema,
  conversationRunEventSchema,
  conversationSearchInputSchema,
  conversationSearchResponseSchema,
  conversationSummarySchema,
  conversationTaskListSchema,
  conversationTimelinePageInputSchema,
  createProjectEntryInputSchema,
  createConversationInputSchema,
  DEFAULT_APPLICATION_SETTINGS,
  emptyIpcArgumentsSchema,
  ensureTeamMemberConversationInputSchema,
  forkConversationInputSchema,
  gitFileDiffInputSchema,
  gitOperationInputSchema,
  gitReviewSnapshotSchema,
  IPC_CHANNELS,
  isGptReasoningSummaryModel,
  isReasoningOptionEnabled,
  isReasoningOptionSupportedByApiFormat,
  listProjectEntriesInputSchema,
  managedBrowserBoundsInputSchema,
  managedBrowserCommandInputSchema,
  managedBrowserEventSchema,
  managedBrowserSnapshotSchema,
  pluginCatalogEntrySchema,
  runtimeInfoSchema,
  resolveContextCompressionThresholdTokens,
  replaceLatestConversationMessageInputSchema,
  readConversationAttachmentPreviewInputSchema,
  renameTeamInstanceInputSchema,
  reorderTeamInstancesInputSchema,
  saveModelConfigurationInputSchema,
  setDefaultModelInputSchema,
  setConversationModelSelectionInputSchema,
  setConversationPermissionModeInputSchema,
  testModelConnectionInputSchema,
  setConversationProjectInputSchema,
  setProjectTeamsInNavigatorInputSchema,
  sendConversationMessageInputSchema,
  terminalSessionEventSchema,
  terminalSessionOpenInputSchema,
  workspaceBrowserTabOpenRequestSchema,
  workspaceTerminalTabCloseRequestSchema,
  workspaceTerminalTabOpenedInputSchema,
  workspaceTerminalTabOpenRequestSchema,
} from "./index.js";

describe("protocol bootstrap contract", () => {
  it("carries the committed user messages with the pending queue consumption event", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const message = { attachments: [], content: "不用侧边终端", conversationId,
      createdAt: "2026-09-08T00:00:00.000Z", id: "00000000-0000-4000-8000-000000000002",
      kind: "message", modelId: null, role: "user", runId: "00000000-0000-4000-8000-000000000003", status: "completed" };
    const event = { conversationId, pendingMessages: [], type: "pending_messages.updated" };
    expect(conversationRunEventSchema.parse(event)).toEqual(event);
    expect(conversationRunEventSchema.parse({ ...event, consumedMessages: [message] }))
      .toEqual({ ...event, consumedMessages: [message] });
    expect(conversationRunEventSchema.safeParse({ ...event, consumedMessages: [{ ...message, id: "invalid" }] }).success).toBe(false);
  });

  it("accepts one timeline cursor and rejects mixed navigation modes", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    expect(conversationTimelinePageInputSchema.parse({ conversationId, afterSequence: 120 }).limit).toBe(120);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, reviewRunId: conversationId, beforeSequence: 120 }).success).toBe(true);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, reviewRunId: null, view: "active_tools" }).success).toBe(false);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, reviewRunId: null, aroundItemId: conversationId }).success).toBe(false);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, aroundItemId: conversationId }).success).toBe(true);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, beforeSequence: 121, afterSequence: 1 }).success).toBe(false);
    expect(conversationTimelinePageInputSchema.safeParse({ conversationId, aroundItemId: conversationId, beforeSequence: 121 }).success).toBe(false);
  });

  it("accepts ended Subagents and defaults legacy Agent message file changes", () => {
    const now = "2026-09-05T00:00:00.000Z";
    expect(conversationSummarySchema.parse({
      activeRunId: null,
      createdAt: now,
      id: "00000000-0000-4000-8000-000000000001",
      lastRunStatus: "completed",
      projectId: null,
      subagentTaskStatus: "ended",
      title: "已结束助手",
      updatedAt: now,
    }).subagentTaskStatus).toBe("ended");
    const message = conversationAgentMessageItemSchema.parse({
      content: "完成",
      conversationId: "00000000-0000-4000-8000-000000000001",
      createdAt: now,
      id: "00000000-0000-4000-8000-000000000002",
      kind: "agent_message",
      readAt: null,
      runId: null,
      senderConversationId: "00000000-0000-4000-8000-000000000003",
      senderTitle: "执行助手",
      status: "unread",
    });
    expect(message.fileChanges).toEqual([]);
    expect(conversationAgentMessageItemSchema.safeParse({ ...message, handoff: true }).success).toBe(true);
    expect(conversationAgentMessageItemSchema.safeParse({ ...message, handoff: "yes" }).success).toBe(false);
    expect(conversationAgentMessageItemSchema.parse({ ...message, deliveryMode: "queue" }).deliveryMode).toBe("queue");
    expect(conversationAgentMessageItemSchema.parse({ ...message, deliveryMode: "steer" }).deliveryMode).toBe("steer");
    expect(conversationAgentMessageItemSchema.safeParse({ ...message, deliveryMode: "replace" }).success).toBe(false);
    expect(conversationRunEventSchema.parse({
      conversationId: message.conversationId,
      message,
      type: "agent_message.received",
    })).toMatchObject({
      message: { id: message.id },
      type: "agent_message.received",
    });
    expect(() => conversationRunEventSchema.parse({
      conversationId: message.conversationId,
      type: "agent_message.received",
    })).toThrow();
  });

  it("accepts an optional Team project association while editing", () => {
    const teamInstanceId = "00000000-0000-4000-8000-000000000001";
    const projectId = "00000000-0000-4000-8000-000000000002";
    expect(renameTeamInstanceInputSchema.parse({
      name: "项目交付组",
      projectId,
      teamInstanceId,
    })).toEqual({ name: "项目交付组", projectId, teamInstanceId });
    expect(renameTeamInstanceInputSchema.parse({
      name: "共享交付组",
      projectId: null,
      teamInstanceId,
    })).toEqual({ name: "共享交付组", projectId: null, teamInstanceId });
  });

  it("validates complete Team instance reorder identifiers without duplicates", () => {
    const first = "00000000-0000-4000-8000-000000000001";
    const second = "00000000-0000-4000-8000-000000000002";
    expect(reorderTeamInstancesInputSchema.parse({ teamInstanceIds: [second, first] }))
      .toEqual({ teamInstanceIds: [second, first] });
    expect(() => reorderTeamInstancesInputSchema.parse({ teamInstanceIds: [first, first] }))
      .toThrow("duplicate identifiers");
  });

  it("keeps Agent and Subagent avatar icons in one bounded catalog", () => {
    expect(AGENT_AVATAR_ICONS).toHaveLength(63);
    expect(new Set(AGENT_AVATAR_ICONS).size).toBe(AGENT_AVATAR_ICONS.length);
    expect(agentAvatarIconSchema.parse("brain")).toBe("brain");
    expect(() => agentAvatarIconSchema.parse("arbitrary-svg")).toThrow();
  });

  it("validates scoped approval and Agent allow rules", () => {
    expect(approveToolChangeInputSchema.parse({
      approved: true,
      runId: "00000000-0000-4000-8000-000000000001",
      toolId: "00000000-0000-4000-8000-000000000002",
    }).scope).toBe("once");
    expect(approveToolChangeInputSchema.parse({
      approved: true,
      runId: "00000000-0000-4000-8000-000000000001",
      scope: "session",
      toolId: "00000000-0000-4000-8000-000000000002",
    }).scope).toBe("session");
    expect(() => approveToolChangeInputSchema.parse({
      approved: true,
      runId: "00000000-0000-4000-8000-000000000001",
      scope: "agent",
      toolId: "00000000-0000-4000-8000-000000000002",
    })).toThrow();
    expect(agentPermissionRuleSchema.parse({ tool: "run_command", pattern: "mvn package *" }))
      .toEqual({ pattern: "mvn package *", tool: "run_command" });
    expect(agentPermissionRuleSchema.parse({ tool: "browser_control", pattern: "navigate https://example.com/*" }))
      .toEqual({ pattern: "navigate https://example.com/*", tool: "browser_control" });
    expect(() => agentPermissionRuleSchema.parse({ tool: "run_command", pattern: "mvn * test" }))
      .toThrow();
    expect(() => approveToolChangeInputSchema.parse({
      approved: true,
      runId: "00000000-0000-4000-8000-000000000001",
      scope: "global",
      toolId: "00000000-0000-4000-8000-000000000002",
    })).toThrow();
  });

  it("defaults browser control to ask when loading settings saved before the policy existed", () => {
    const { ["browser-control"]: browserControl, ...legacyPermissionPolicies } =
      DEFAULT_APPLICATION_SETTINGS.permissionPolicies;
    expect(browserControl).toBe("ask");
    const settings = applicationSettingsSchema.parse({
      ...DEFAULT_APPLICATION_SETTINGS,
      permissionPolicies: legacyPermissionPolicies,
    });

    expect(settings.permissionPolicies["browser-control"]).toBe("ask");
    expect(settings.general.approvalReviewer).toBe("user");
  });

  it("accepts AI approval review independently from the permission mode", () => {
    const settings = applicationSettingsSchema.parse({
      ...DEFAULT_APPLICATION_SETTINGS,
      general: {
        ...DEFAULT_APPLICATION_SETTINGS.general,
        approvalReviewer: "auto_review",
        defaultPermissionMode: "ask_before_changes",
      },
    });

    expect(settings.general.approvalReviewer).toBe("auto_review");
    expect(settings.general.defaultPermissionMode).toBe("ask_before_changes");
  });

  it("accepts the persisted Agent conversation-selector preference", () => {
    const settings = structuredClone(DEFAULT_APPLICATION_SETTINGS);
    const firstAgent = settings.agentDirectory.agents[0];
    expect(firstAgent).toBeDefined();
    if (firstAgent === undefined) return;

    const parsed = applicationSettingsSchema.parse({
      ...settings,
      agentDirectory: {
        ...settings.agentDirectory,
        agents: settings.agentDirectory.agents.map((agent, index) => (
          index === 0 ? { ...agent, conversationSelectable: false } : agent
        )),
      },
    });

    expect(parsed.agentDirectory.agents[0]?.conversationSelectable).toBe(false);
  });

  it("ships a focused six-role development team with mandatory specialist delegation", () => {
    const team = DEFAULT_APPLICATION_SETTINGS.agentDirectory.teams.find(
      (candidate) => candidate.id === "default-team",
    );
    expect(team).toMatchObject({
      leadAgentId: "team-lead",
      memberIds: [
        "team-lead",
        "requirements-analyst",
        "solution-architect",
        "frontend-engineer",
        "backend-engineer",
        "qa-engineer",
      ],
    });
    expect(team?.instructions).toContain("每个工作项至少委派一位专业成员");
    expect(team?.memberIds.map((agentId) =>
      DEFAULT_APPLICATION_SETTINGS.agentDirectory.agents.find((agent) => agent.id === agentId)?.name
    )).toEqual([
      "Team Lead",
      "需求分析师",
      "架构师",
      "前端开发",
      "后端开发",
      "测试工程师",
    ]);
  });

  it("bounds clipboard text at the IPC boundary", () => {
    expect(clipboardWriteTextIpcArgumentsSchema.parse(["# reply\n"])).toEqual(["# reply\n"]);
    expect(() => clipboardWriteTextIpcArgumentsSchema.parse(["x".repeat(2_000_001)])).toThrow();
  });

  it("keeps Plugin catalog records declarative and redacts managed paths", () => {
    expect(pluginCatalogEntrySchema.parse({
      contentHash: "a".repeat(64),
      enabled: true,
      id: "example.plugin",
      name: "Example Plugin",
      updatedAt: "2026-08-27T00:00:00.000Z",
      version: "1.0.0",
    })).toMatchObject({ id: "example.plugin" });
    expect(() => pluginCatalogEntrySchema.parse({
      contentHash: "a".repeat(64),
      enabled: true,
      id: "example.plugin",
      name: "Example Plugin",
      rootPath: "C:\\Users\\example\\.agent\\plugins\\example",
      updatedAt: "2026-08-27T00:00:00.000Z",
      version: "1.0.0",
    })).toThrow();
  });

  it("validates a configured model connection test request", () => {
    expect(testModelConnectionInputSchema.parse({
      modelId: "gpt-5.6",
      providerId: "00000000-0000-4000-8000-000000000001",
    })).toMatchObject({ modelId: "gpt-5.6" });
    expect(() => testModelConnectionInputSchema.parse({
      modelId: "",
      providerId: "invalid",
    })).toThrow();
  });

  it("validates persisted conversation model selections", () => {
    const selection = {
      modelId: "gpt-5.6",
      providerId: "00000000-0000-4000-8000-000000000001",
      reasoning: { kind: "effort" as const, value: "high" as const },
    };
    expect(setConversationModelSelectionInputSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      modelSelection: selection,
    }).modelSelection).toEqual(selection);
    expect(() => setConversationModelSelectionInputSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      modelSelection: { ...selection, providerId: "invalid" },
    })).toThrow();
  });

  it("validates application storage location state", () => {
    expect(applicationStorageLocationSchema.parse({
      activePath: "C:\\Users\\demo\\.aster",
      canChange: true,
      configuredPath: "D:\\AsterData",
      configurationError: false,
      defaultPath: "C:\\Users\\demo\\.aster",
      restartRequired: true,
      source: "custom",
    })).toMatchObject({ source: "custom", restartRequired: true });

    expect(() => applicationStorageLocationSchema.parse({
      activePath: "",
      canChange: true,
      configuredPath: "D:\\AsterData",
      configurationError: false,
      defaultPath: "C:\\Users\\demo\\.aster",
      restartRequired: true,
      source: "custom",
    })).toThrow();
  });

  it("validates a persisted Conversation permission preference", () => {
    expect(setConversationPermissionModeInputSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      permissionMode: "full_access",
    }).permissionMode).toBe("full_access");
    expect(() => setConversationPermissionModeInputSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      permissionMode: "allow_once",
    })).toThrow();
  });

  it("accepts the minimal desktop runtime contract", () => {
    const runtime = runtimeInfoSchema.parse({
      appVersion: "0.1.0",
      platform: "win32",
      capabilities: {
        mode: "desktop",
        workspace: false,
        fileWrite: false,
        process: false,
        pty: false,
        git: false,
        managedBrowser: false,
        mcp: false,
        skills: false,
        docxConversion: false
      }
    });

    expect(runtime.platform).toBe("win32");
    expect(IPC_CHANNELS.windowToggleMaximize).toBe("window.toggle_maximize");
    expect(IPC_CHANNELS.applicationSettingsChooseStorageLocation)
      .toBe("application_settings.choose_storage_location");
  });

  it("rejects undeclared capability fields", () => {
    expect(() =>
      capabilitySetSchema.parse({
        mode: "mock",
        workspace: false,
        fileWrite: false,
        process: false,
        pty: false,
        git: false,
        managedBrowser: false,
        mcp: false,
        skills: false,
        docxConversion: false,
        shell: true
      }),
    ).toThrow();
  });

  it("rejects IPC arguments during bootstrap", () => {
    expect(() => emptyIpcArgumentsSchema.parse(["unexpected"])).toThrow();
  });

  it("validates the terminal-tab open handshake without accepting blank names", () => {
    const requestId = "00000000-0000-4000-8000-000000000001";
    expect(workspaceTerminalTabOpenRequestSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      projectId: "00000000-0000-4000-8000-000000000003",
      requestedName: "构建日志",
      requestId,
      session: {
        projectId: "00000000-0000-4000-8000-000000000003",
        sessionId: "00000000-0000-4000-8000-000000000004",
        shellLabel: "PWSH（PowerShell 7）",
      },
    })).toMatchObject({ requestedName: "构建日志" });
    expect(workspaceTerminalTabOpenedInputSchema.parse({
      requestId,
      resolvedName: "构建日志 (1)",
    })).toMatchObject({ resolvedName: "构建日志 (1)" });
    expect(workspaceTerminalTabOpenedInputSchema.parse({ requestId, reason: "workspace_mismatch" }))
      .toEqual({ requestId, reason: "workspace_mismatch" });
    expect(() => workspaceTerminalTabOpenedInputSchema.parse({ requestId, reason: "foreign" })).toThrow();
    expect(() => workspaceTerminalTabOpenedInputSchema.parse({ requestId, reason: "workspace_mismatch", resolvedName: "fake" })).toThrow();
    expect(() => workspaceTerminalTabOpenedInputSchema.parse({ requestId, resolvedName: "  " }))
      .toThrow();
  });

  it("validates the browser-tab open handshake with an already-created isolated session", () => {
    expect(workspaceBrowserTabOpenRequestSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000002",
      projectId: "00000000-0000-4000-8000-000000000003",
      requestedName: "资料",
      requestId: "00000000-0000-4000-8000-000000000001",
      session: {
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId: "00000000-0000-4000-8000-000000000004",
        title: "Example",
        url: "https://example.test/",
        zoomPercent: 100,
      },
    })).toMatchObject({ requestedName: "资料" });
  });

  it("validates bounded developer-tool contracts", () => {
    const sessionId = "00000000-0000-4000-8000-000000000001";
    const projectId = "00000000-0000-4000-8000-000000000002";
    expect(terminalSessionOpenInputSchema.parse({ columns: 120, projectId, rows: 36 }))
      .toEqual({ columns: 120, projectId, rows: 36 });
    expect(() => terminalSessionOpenInputSchema.parse({ columns: 0, projectId, rows: 36 }))
      .toThrow();
    expect(terminalSessionEventSchema.parse({ data: "ready\r\n", nextCursor: 7, sessionId, type: "data" }))
      .toMatchObject({ type: "data" });
    expect(() => terminalSessionEventSchema.parse({ data: "ready", nextCursor: -1, sessionId, type: "data" }))
      .toThrow();
    expect(() => terminalSessionEventSchema.parse({ data: "ready", sessionId, type: "data" }))
      .toThrow();
    expect(workspaceTerminalTabCloseRequestSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000003",
      sessionId,
    })).toEqual({
      conversationId: "00000000-0000-4000-8000-000000000003",
      sessionId,
    });
    expect(managedBrowserBoundsInputSchema.parse({
      height: 600,
      sessionId,
      visible: true,
      width: 900,
      x: 400,
      y: 80,
    })).toMatchObject({ visible: true, width: 900 });
    expect(managedBrowserCommandInputSchema.parse({
      command: "zoomIn",
      sessionId,
    })).toEqual({ command: "zoomIn", sessionId });
    expect(managedBrowserCommandInputSchema.parse({
      command: "showMenu",
      sessionId,
      x: 880,
      y: 112,
    })).toEqual({ command: "showMenu", sessionId, x: 880, y: 112 });
    expect(managedBrowserCommandInputSchema.parse({
      command: "showDownloads",
      sessionId,
      x: 848,
      y: 112,
    })).toEqual({ command: "showDownloads", sessionId, x: 848, y: 112 });
    expect(managedBrowserCommandInputSchema.parse({
      command: "showFind",
      sessionId,
      x: 848,
      y: 112,
    })).toEqual({ command: "showFind", sessionId, x: 848, y: 112 });
    expect(managedBrowserEventSchema.parse({
      sessionId,
      type: "openGlobalSearch",
    })).toEqual({ sessionId, type: "openGlobalSearch" });
    expect(managedBrowserCommandInputSchema.parse({
      colorScheme: "light",
      command: "setColorScheme",
      sessionId,
    })).toEqual({ colorScheme: "light", command: "setColorScheme", sessionId });
    expect(managedBrowserCommandInputSchema.parse({
      canCreateSideChat: true,
      canOpenGitReview: false,
      canOpenTerminal: true,
      command: "showWorkspaceAddMenu",
      sessionId,
      x: 400,
      y: 80,
    })).toMatchObject({ command: "showWorkspaceAddMenu", x: 400, y: 80 });
    expect(managedBrowserEventSchema.parse({
      session: {
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        sessionId,
        title: "Example",
        url: "https://example.com/",
        zoomPercent: 125,
      },
      type: "state",
    })).toMatchObject({ session: { zoomPercent: 125 }, type: "state" });
    expect(() => managedBrowserEventSchema.parse({
      message: "x".repeat(2_001),
      sessionId,
      type: "error",
    })).toThrow();
    expect(managedBrowserEventSchema.parse({
      sessionId,
      type: "openSettings",
    })).toEqual({ sessionId, type: "openSettings" });
    expect(managedBrowserEventSchema.parse({
      action: "openFiles",
      sessionId,
      type: "workspaceAddMenu",
    })).toEqual({ action: "openFiles", sessionId, type: "workspaceAddMenu" });
    expect(managedBrowserEventSchema.parse({
      pageTitle: "Docs",
      pageUrl: "https://example.com/docs",
      sessionId,
      text: "Selected paragraph",
      type: "quoteSelection",
    })).toEqual({
      pageTitle: "Docs",
      pageUrl: "https://example.com/docs",
      sessionId,
      text: "Selected paragraph",
      type: "quoteSelection",
    });
    expect(() => managedBrowserEventSchema.parse({
      pageTitle: "Docs",
      pageUrl: "https://example.com/docs",
      sessionId,
      text: "",
      type: "quoteSelection",
    })).toThrow();
    expect(managedBrowserSnapshotSchema.parse({
      data: "c25hcHNob3Q=",
      height: 600,
      mimeType: "image/jpeg",
      width: 900,
    })).toMatchObject({ height: 600, width: 900 });
    expect(gitReviewSnapshotSchema.parse({
      ahead: 0,
      behind: 1,
      branch: "develop",
      branches: [{ current: true, name: "develop", upstream: "origin/develop" }],
      changes: [{
        additions: 2,
        deletions: 1,
        isStaged: false,
        originalPath: null,
        path: "src/app.ts",
        status: " M",
      }],
      isRepository: true,
      projectId,
      refreshedAt: "2026-08-28T00:00:00.000Z",
      upstream: "origin/develop",
    }).changes).toHaveLength(1);
    expect(gitFileDiffInputSchema.parse({ path: "src/app.ts", projectId }))
      .toEqual({ path: "src/app.ts", projectId });
    expect(gitOperationInputSchema.parse({
      action: "untrackFiles",
      paths: ["src/app.ts"],
      projectId,
    })).toMatchObject({ action: "untrackFiles" });
    expect(gitOperationInputSchema.parse({
      action: "stageFiles",
      paths: ["src/app.ts", "src/new-file.ts"],
      projectId,
    })).toMatchObject({ action: "stageFiles" });
    expect(gitOperationInputSchema.parse({
      action: "commit",
      message: "feat: test",
      paths: ["src/app.ts"],
      projectId,
    })).toMatchObject({ action: "commit" });
    expect(() => gitOperationInputSchema.parse({ action: "commit", message: "feat: test", projectId }))
      .toThrow();
    expect(gitOperationInputSchema.parse({
      action: "createBranch",
      branch: "feature/review-menu",
      projectId,
      startPoint: "develop",
    })).toEqual({
      action: "createBranch",
      branch: "feature/review-menu",
      projectId,
      startPoint: "develop",
    });
    expect(() => gitOperationInputSchema.parse({ action: "stageFile", path: "../outside", projectId }))
      .toThrow();
    expect(IPC_CHANNELS.managedBrowserOpen).toBe("managed_browser.open");
    expect(IPC_CHANNELS.managedBrowserCapture).toBe("managed_browser.capture");
    expect(IPC_CHANNELS.browserClearData).toBe("browser.clear_data");
    expect(browserConfigurationSchema.parse({ defaultZoomPercent: 125, version: 1 }))
      .toEqual({
        askForDownloadLocation: false,
        downloadDirectory: "",
        savePasswords: true,
        defaultZoomPercent: 125,
        searchEngine: "google",
        version: 1,
      });
  });

  it("validates project entry creation paths", () => {
    const projectId = "00000000-0000-4000-8000-000000000001";
    expect(createProjectEntryInputSchema.parse({
      kind: "file",
      path: "src/new-file.ts",
      projectId,
    })).toEqual({ kind: "file", path: "src/new-file.ts", projectId });
    expect(() => createProjectEntryInputSchema.parse({
      kind: "directory",
      path: "../outside",
      projectId,
    })).toThrow();
  });

  it("accepts project-free temporary conversations", () => {
    expect(createConversationInputSchema.parse({})).toEqual({});
    expect(
      conversationSummarySchema.parse({
        activeRunId: null,
        createdAt: "2026-08-15T00:00:00.000Z",
        id: "00000000-0000-4000-8000-000000000001",
        lastRunStatus: null,
        projectId: null,
        title: "临时对话",
        updatedAt: "2026-08-15T00:00:00.000Z"
      })
    ).toMatchObject({
      activeSubagentCount: 0,
      archivedAt: null,
      hasUnreadResult: false,
      teamWorkItemId: null,
      threadKind: "agent",
    });
    expect(
      conversationSummarySchema.parse({
        activeRunId: null,
        createdAt: "2026-08-15T00:00:00.000Z",
        id: "00000000-0000-4000-8000-000000000001",
        lastRunStatus: null,
        projectId: null,
        title: "临时对话",
        updatedAt: "2026-08-15T00:00:00.000Z"
      }).projectId
    ).toBeNull();
  });

  it("validates Agent thread identity at the protocol boundary", () => {
    const agent = {
      avatarIcon: "sparkles" as const,
      id: "team-lead",
      instructions: "负责拆分和汇总任务。",
      isDefault: false,
      name: "Team Lead",
      role: "团队负责人",
    };

    expect(createConversationInputSchema.parse({
      agent,
      teamId: "default-team",
      threadKind: "team_lead",
    })).toMatchObject({ agent, teamId: "default-team", threadKind: "team_lead" });
    expect(createConversationInputSchema.parse({
      agent,
      parentConversationId: "00000000-0000-4000-8000-000000000009",
      teamId: "default-team",
      threadKind: "team_lead",
    })).toMatchObject({ parentConversationId: "00000000-0000-4000-8000-000000000009" });
    expect(() => createConversationInputSchema.parse({
      agent: { ...agent, avatarIcon: "arbitrary-svg" },
    })).toThrow();
    expect(() => createConversationInputSchema.parse({
      agent,
      threadKind: "team_lead",
    })).toThrow("must belong to a team");
    expect(createConversationInputSchema.parse({
      threadKind: "agent",
    })).toEqual({ threadKind: "agent" });
    expect(() => createConversationInputSchema.parse({
      teamId: "default-team",
      threadKind: "agent",
    })).toThrow("must identify its Agent profile");
    expect(() => createConversationInputSchema.parse({
      parentConversationId: "00000000-0000-4000-8000-000000000009",
      threadKind: "agent",
    })).toThrow("Only Team Lead execution conversations");
    expect(() => createConversationInputSchema.parse({
      threadKind: "subagent",
    })).toThrow();
  });

  it("validates conversation project assignment", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const projectId = "00000000-0000-4000-8000-000000000002";

    expect(setConversationProjectInputSchema.parse({ conversationId, projectId }))
      .toEqual({ conversationId, projectId });
    expect(setConversationProjectInputSchema.parse({ conversationId, projectId: null }))
      .toEqual({ conversationId, projectId: null });
    expect(() => setConversationProjectInputSchema.parse({ conversationId }))
      .toThrow();
  });

  it("validates optional assistant-message boundaries for conversation forks", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const throughMessageId = "00000000-0000-4000-8000-000000000002";

    expect(forkConversationInputSchema.parse({ conversationId })).toEqual({ conversationId });
    expect(forkConversationInputSchema.parse({ conversationId, throughMessageId })).toEqual({
      conversationId,
      throughMessageId,
    });
    expect(() => forkConversationInputSchema.parse({
      conversationId,
      throughMessageId: "not-a-message-id",
    })).toThrow();
    expect(() => forkConversationInputSchema.parse({
      conversationId,
      throughMessageId,
      includeFutureMessages: true,
    })).toThrow();
  });

  it("treats task lists saved before lifecycle support as active", () => {
    const taskList = conversationTaskListSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      tasks: [{
        id: "00000000-0000-4000-8000-000000000002",
        status: "running",
        title: "分析需求"
      }],
      updatedAt: "2026-08-15T00:00:00.000Z"
    });

    expect(taskList.closedAt).toBeNull();
    expect(taskList.status).toBe("active");
  });

  it("accepts blocked and failed task states for persisted task lists", () => {
    const taskList = conversationTaskListSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      tasks: [
        { id: "00000000-0000-4000-8000-000000000002", reason: "等待用户确认写入", status: "blocked", title: "等待用户审批" },
        { id: "00000000-0000-4000-8000-000000000003", reason: "构建命令退出", status: "failed", title: "工具执行失败" },
      ],
      updatedAt: "2026-08-27T00:00:00.000Z",
    });

    expect(taskList.tasks.map((task) => task.status)).toEqual(["blocked", "failed"]);
    expect(taskList.tasks.map((task) => task.reason)).toEqual(["等待用户确认写入", "构建命令退出"]);
  });

  it("accepts multiple running tasks in one conversation task list", () => {
    const taskList = conversationTaskListSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      tasks: [
        { id: "00000000-0000-4000-8000-000000000002", status: "running", title: "调查问题" },
        { id: "00000000-0000-4000-8000-000000000003", status: "running", title: "补充测试" },
      ],
      updatedAt: "2026-09-05T00:00:00.000Z",
    });

    expect(taskList.tasks.map((task) => task.status)).toEqual(["running", "running"]);
  });

  it("keeps task lists saved before task reasons compatible", () => {
    const taskList = conversationTaskListSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      tasks: [{ id: "00000000-0000-4000-8000-000000000002", status: "blocked", title: "等待输入" }],
      updatedAt: "2026-08-27T00:00:00.000Z",
    });

    expect(taskList.tasks[0]?.reason).toBeNull();
    expect(() => conversationTaskListSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      tasks: [{
        id: "00000000-0000-4000-8000-000000000002",
        reason: "不应保留",
        status: "running",
        title: "执行中",
      }],
      updatedAt: "2026-08-27T00:00:00.000Z",
    })).toThrow("Only blocked and failed tasks may include a reason.");
  });

  it("accepts per-run model, permission and reasoning settings", () => {
    expect(
      sendConversationMessageInputSchema.parse({
        content: "检查项目",
        conversationId: "00000000-0000-4000-8000-000000000001",
        modelId: "gpt-5.6",
        permissionMode: "ask_before_changes",
        reasoning: { kind: "effort", value: "high" }
      })
    ).toMatchObject({
      modelId: "gpt-5.6",
      permissionMode: "ask_before_changes",
      reasoning: { kind: "effort", value: "high" }
    });
  });

  it("validates replacement of the latest sent user message", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const messageId = "00000000-0000-4000-8000-000000000002";
    const attachmentId = "00000000-0000-4000-8000-000000000003";

    expect(replaceLatestConversationMessageInputSchema.parse({
      attachmentIds: [attachmentId],
      content: "修改后的任务",
      conversationId,
      messageId,
      permissionMode: "ask_before_changes",
    })).toEqual({
      attachmentIds: [attachmentId],
      content: "修改后的任务",
      conversationId,
      messageId,
      permissionMode: "ask_before_changes",
    });
    expect(replaceLatestConversationMessageInputSchema.parse({
      attachmentIds: [attachmentId],
      content: "",
      conversationId,
      messageId,
    })).toMatchObject({ attachmentIds: [attachmentId], content: "" });
    expect(() => replaceLatestConversationMessageInputSchema.parse({
      content: "",
      conversationId,
      messageId,
    })).toThrow();
    expect(() => replaceLatestConversationMessageInputSchema.parse({
      content: "无效引用",
      conversationId,
      messageId,
      referencedConversationIds: [conversationId],
    })).toThrow("cannot reference itself");
  });

  it("carries an applied project file change on a completed tool event", () => {
    const event = conversationRunEventSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      fileChange: {
        operation: "write_file",
        path: "src/new-file.ts",
        projectId: "00000000-0000-4000-8000-000000000002",
      },
      runId: "00000000-0000-4000-8000-000000000003",
      tool: {
        arguments: "{}",
        batchId: null,
        conversationId: "00000000-0000-4000-8000-000000000001",
        createdAt: "2026-08-17T00:00:00.000Z",
        diff: "--- a/src/new-file.ts\n+++ b/src/new-file.ts",
        executionMode: "parallel",
        id: "00000000-0000-4000-8000-000000000004",
        kind: "tool",
        name: "write_file",
        result: "{}",
        runId: "00000000-0000-4000-8000-000000000003",
        status: "completed",
      },
      type: "tool.completed",
    });

    expect(event.type).toBe("tool.completed");
    if (event.type !== "tool.completed") throw new Error("Expected a completed tool event.");
    expect(event.fileChange).toEqual({
      operation: "write_file",
      path: "src/new-file.ts",
      projectId: "00000000-0000-4000-8000-000000000002",
    });
    expect(event.tool.executionMode).toBe("parallel");
  });

  it("accepts a streamed command output event", () => {
    expect(conversationRunEventSchema.parse({
      commandId: "00000000-0000-4000-8000-000000000005",
      conversationId: "00000000-0000-4000-8000-000000000001",
      delta: "正在输出\n",
      done: false,
      exitCode: null,
      runId: "00000000-0000-4000-8000-000000000003",
      status: "running",
      stream: "stdout",
      timedOut: false,
      toolId: "00000000-0000-4000-8000-000000000004",
      type: "tool.output_delta",
      truncated: false,
    })).toMatchObject({
      delta: "正在输出\n",
      done: false,
      exitCode: null,
      status: "running",
      stream: "stdout",
      timedOut: false,
      type: "tool.output_delta",
      truncated: false,
    });
  });

  it("carries a replaceable reasoning preview delta", () => {
    expect(conversationRunEventSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      delta: "正在检查模型适配器",
      kind: "summary",
      messageId: "00000000-0000-4000-8000-000000000003",
      modelId: "test-model",
      reset: true,
      runId: "00000000-0000-4000-8000-000000000002",
      type: "assistant.reasoning_delta"
    })).toMatchObject({
      delta: "正在检查模型适配器",
      kind: "summary",
      reset: true,
      type: "assistant.reasoning_delta"
    });
  });

  it("validates bounded conversation search requests and results", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const itemId = "00000000-0000-4000-8000-000000000002";
    expect(conversationSearchInputSchema.parse({ query: "缓存命中" }))
      .toEqual({ limit: 50, query: "缓存命中" });
    expect(conversationSearchResponseSchema.parse([{
      content: "分析缓存命中率",
      conversationId,
      conversationTitle: "性能排查",
      createdAt: "2026-09-04T00:00:00.000Z",
      itemId,
      parentConversationId: null,
      projectId: null,
      role: "assistant",
      sequence: 1,
      threadKind: "agent",
    }])).toHaveLength(1);
    expect(() => conversationSearchInputSchema.parse({ query: "" })).toThrow();
  });

  it("carries a transient model progress update", () => {
    expect(conversationRunEventSchema.parse({
      conversationId: "00000000-0000-4000-8000-000000000001",
      delta: "已确认问题位置，准备修改文件",
      kind: "progress",
      messageId: "00000000-0000-4000-8000-000000000003",
      modelId: "test-model",
      reset: true,
      runId: "00000000-0000-4000-8000-000000000002",
      type: "assistant.reasoning_delta"
    })).toMatchObject({
      delta: "已确认问题位置，准备修改文件",
      kind: "progress",
      reset: true,
      type: "assistant.reasoning_delta"
    });
  });

  it("carries a durable model retry timeline update", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const runId = "00000000-0000-4000-8000-000000000002";
    expect(conversationRunEventSchema.parse({
      conversationId,
      retry: {
        attempt: 2,
        conversationId,
        createdAt: "2026-09-02T00:00:00.000Z",
        id: "00000000-0000-4000-8000-000000000003",
        kind: "model_retry",
        maxAttempts: 5,
        reason: "HTTP 402: Insufficient Balance",
        retryInMs: 2_000,
        runId,
        status: "retrying",
        updatedAt: "2026-09-02T00:00:02.000Z",
      },
      runId,
      type: "model.retry_updated",
    })).toMatchObject({
      retry: {
        attempt: 2,
        kind: "model_retry",
        status: "retrying",
      },
      type: "model.retry_updated",
    });
  });

  it("validates the project team navigator visibility preference", () => {
    const projectId = "00000000-0000-4000-8000-000000000001";
    expect(setProjectTeamsInNavigatorInputSchema.parse({
      projectId,
      showTeamsInNavigator: true,
    })).toEqual({ projectId, showTeamsInNavigator: true });
    expect(() => setProjectTeamsInNavigatorInputSchema.parse({
      projectId,
      showTeamsInNavigator: "true",
    })).toThrow();
  });

  it("validates the durable shared Team member conversation request", () => {
    expect(ensureTeamMemberConversationInputSchema.parse({
      agentId: "frontend-engineer",
      teamId: "default-team",
    })).toEqual({
      agentId: "frontend-engineer",
      teamId: "default-team",
    });
    expect(() => ensureTeamMemberConversationInputSchema.parse({
      agentId: "",
      teamId: "default-team",
    })).toThrow();
  });

  it("carries persisted full reasoning on assistant timeline messages", () => {
    expect(conversationMessageItemSchema.parse({
      attachments: [],
      content: "最终回答",
      conversationId: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-08-30T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000003",
      kind: "message",
      modelId: "deepseek-v4-flash",
      reasoningContent: "先分析问题，再验证答案。",
      role: "assistant",
      runId: "00000000-0000-4000-8000-000000000002",
      status: "completed",
    })).toMatchObject({
      reasoningContent: "先分析问题，再验证答案。",
      role: "assistant",
    });
  });

  it("accepts attachment-only messages and rejects completely empty messages", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    const attachmentId = "00000000-0000-4000-8000-000000000002";
    expect(sendConversationMessageInputSchema.parse({
      attachmentIds: [attachmentId],
      content: "",
      conversationId,
    })).toEqual({ attachmentIds: [attachmentId], content: "", conversationId });
    expect(() => sendConversationMessageInputSchema.parse({
      content: "",
      conversationId,
    })).toThrow("text, an attachment, or a project file reference");
  });

  it("validates bounded conversation attachment image previews", () => {
    const input = {
      attachmentId: "00000000-0000-4000-8000-000000000002",
      conversationId: "00000000-0000-4000-8000-000000000001",
    };
    expect(readConversationAttachmentPreviewInputSchema.parse(input)).toEqual(input);
    expect(conversationAttachmentPreviewSchema.parse({
      data: "AQID",
      mimeType: "image/png",
    })).toEqual({ data: "AQID", mimeType: "image/png" });
    expect(() => readConversationAttachmentPreviewInputSchema.parse({
      ...input,
      attachmentId: "not-an-id",
    })).toThrow();
    expect(() => conversationAttachmentPreviewSchema.parse({
      data: "not base64",
      mimeType: "image/png",
    })).toThrow();
    expect(() => conversationAttachmentPreviewSchema.parse({
      data: "AQI",
      mimeType: "image/png",
    })).toThrow("complete quartets");
  });

  it("accepts unique project file references and rejects invalid paths", () => {
    const conversationId = "00000000-0000-4000-8000-000000000001";
    expect(sendConversationMessageInputSchema.parse({
      content: "",
      conversationId,
      referencedProjectPaths: ["apps/web/src/app.tsx"],
    }).referencedProjectPaths).toEqual(["apps/web/src/app.tsx"]);
    expect(() => sendConversationMessageInputSchema.parse({
      content: "检查文件",
      conversationId,
      referencedProjectPaths: ["../outside.ts"],
    })).toThrow();
    expect(() => sendConversationMessageInputSchema.parse({
      content: "检查文件",
      conversationId,
      referencedProjectPaths: ["README.md", "README.md"],
    })).toThrow("must be unique");
  });

  it("validates estimated conversation context usage", () => {
    expect(
      conversationContextUsageInputSchema.parse({
        conversationId: "00000000-0000-4000-8000-000000000001",
        modelId: "gpt-5.6",
        permissionMode: "ask_before_changes",
        providerId: "00000000-0000-4000-8000-000000000002",
      }),
    ).toMatchObject({ permissionMode: "ask_before_changes" });

    expect(
      conversationContextUsageSchema.parse({
        compressionMode: "tokens",
        compressionThresholdTokens: 64_000,
        estimatedConversationTokens: 120,
        estimatedInputTokens: 260,
        estimatedSkillCatalogTokens: 10,
        estimatedSystemTokens: 40,
        estimatedTaskListTokens: 0,
        estimatedToolDefinitionTokens: 60,
        estimatedToolTokens: 40,
        historyCharacters: 480,
        includedMessageCount: 3,
        omittedMessageCount: 0,
        outputReserveTokens: 8192,
        providerCache: {
          cumulative: {
            cacheCreationInputTokens: 100,
            cachedInputTokens: 1_200,
            hitRate: 0.6,
            inputTokens: 2_000,
            reportedRequestCount: 2,
            requestCount: 3,
          },
          latest: {
            cacheCreationInputTokens: 0,
            cachedInputTokens: 700,
            hitRate: 0.7,
            inputTokens: 1_000,
            outputTokens: 240,
            trendDelta: 0.1,
          },
        },
        skillReserveTokens: 20,
      }).providerCache,
    ).toMatchObject({
      cumulative: { hitRate: 0.6, reportedRequestCount: 2 },
      latest: { hitRate: 0.7, outputTokens: 240 },
    });
  });

  it("validates the optional previous cache hit rate without treating zero as missing", () => {
    const schema = conversationContextUsageSchema.shape.providerCache.unwrap().shape.lastReportedHitRate;
    for (const value of [undefined, 0, 0.54, 1]) expect(schema.safeParse(value).success).toBe(true);
    for (const value of [null, -1, 1.01, NaN, "0.8"]) expect(schema.safeParse(value).success).toBe(false);
  });

  it("validates optional output throughput and preserves unavailable and zero values", () => {
    const schema = conversationContextUsageSchema.shape.providerCache.unwrap().shape.outputTokensPerSecond;
    for (const value of [undefined, null, 0, 12.5]) expect(schema.safeParse(value).success).toBe(true);
    for (const value of [-1, NaN, Infinity, "12.5"]) expect(schema.safeParse(value).success).toBe(false);
  });

  it("validates global context compression thresholds", () => {
    const configuration = contextCompressionConfigurationSchema.parse({
      mode: "percentage",
      percentageThreshold: 80,
      tokenThreshold: 100_000,
      version: 1,
    });

    expect(resolveContextCompressionThresholdTokens(configuration, 128_000)).toBe(102_400);
    expect(resolveContextCompressionThresholdTokens({
      ...configuration,
      mode: "tokens",
      tokenThreshold: 200_000,
    }, 128_000)).toBe(128_000);
    expect(resolveContextCompressionThresholdTokens(configuration, 0)).toBe(100_000);
    expect(() => contextCompressionConfigurationSchema.parse({
      ...configuration,
      percentageThreshold: 0,
    })).toThrow();
  });

  it("allows an optional compression threshold override for each configured model", () => {
    const contextCompression = contextCompressionThresholdSchema.parse({
      mode: "tokens",
      percentageThreshold: 80,
      tokenThreshold: 64_000,
    });

    expect(
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        models: [{
          contextCompression,
          contextWindow: 128_000,
          displayName: "gpt-5.6",
          modelId: "gpt-5.6",
          reasoningOptions: [],
        }],
        providerNote: "用于日常开发",
        providerName: "测试供应商",
        providerWebsiteUrl: "https://example.test",
      }).models[0]?.contextCompression,
    ).toEqual(contextCompression);

    expect(() => contextCompressionThresholdSchema.parse({
      ...contextCompression,
      percentageThreshold: 101,
    })).toThrow();
  });

  it("validates persisted provider icon identifiers", () => {
    const configuration = {
      apiKey: "key",
      apiFormat: "openai-responses" as const,
      baseUrl: "https://example.test/v1",
      models: [{
        contextWindow: 128_000,
        displayName: "gpt-5.6",
        modelId: "gpt-5.6",
        reasoningOptions: [],
      }],
      providerIcon: "deepseek",
      providerName: "测试供应商",
    };

    expect(saveModelConfigurationInputSchema.parse(configuration).providerIcon).toBe("deepseek");
    expect(() => saveModelConfigurationInputSchema.parse({
      ...configuration,
      providerIcon: "unlisted-provider",
    })).toThrow();
  });

  it("validates reasoning options and configured models", () => {
    expect(() =>
      sendConversationMessageInputSchema.parse({
        content: "检查项目",
        conversationId: "00000000-0000-4000-8000-000000000001",
        reasoning: { kind: "effort", value: "custom" }
      })
    ).toThrow();
    expect(
      sendConversationMessageInputSchema.parse({
        content: "检查项目",
        conversationId: "00000000-0000-4000-8000-000000000001",
        reasoning: { kind: "effort", value: "high" }
      }).reasoning
    ).toEqual({ kind: "effort", value: "high" });

    expect(() =>
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-chat-completions",
        baseUrl: "https://example.test/v1",
        defaultModelId: "gpt-5.6",
        models: [{
          contextWindow: 128000,
          displayName: "gpt-5.6",
          modelId: "gpt-5.6",
          reasoningOptions: []
        }],
        providerName: "测试供应商"
      })
    ).toThrow();

    expect(
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        models: [{
          contextWindow: 128000,
          displayName: "gpt-5.6",
          modelId: "gpt-5.6",
          reasoningOptions: [
            { displayName: "无", enabled: false, kind: "effort", value: "none" },
            { kind: "effort", value: "xhigh" },
            { kind: "effort", value: "max" },
            { kind: "custom_effort", value: "provider-defined" },
          ]
        }],
        providerName: "测试供应商"
      }).models[0]?.reasoningOptions,
    ).toEqual([
      { displayName: "无", enabled: false, kind: "effort", value: "none" },
      { kind: "effort", value: "xhigh" },
      { kind: "effort", value: "max" },
      { kind: "custom_effort", value: "provider-defined" },
    ]);

    expect(() =>
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        models: [{
          contextWindow: 128000,
          displayName: "兼容模型",
          modelId: "compatible-model",
          reasoningOptions: [
            { kind: "effort", value: "high" },
            { kind: "custom_effort", value: "high" },
          ]
        }],
        providerName: "测试供应商"
      })
    ).not.toThrow();

    expect(() =>
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-responses",
        baseUrl: "https://example.test/v1",
        models: [
          {
            contextWindow: 128000,
            displayName: "重复模型 1",
            modelId: "compatible-model",
            reasoningOptions: []
          },
          {
            contextWindow: 128000,
            displayName: "重复模型 2",
            modelId: "compatible-model",
            reasoningOptions: []
          }
        ],
        providerName: "测试供应商"
      })
    ).toThrow();

    expect(isReasoningOptionEnabled({ kind: "effort", value: "high" })).toBe(true);
    expect(isReasoningOptionEnabled({ enabled: false, kind: "effort", value: "high" })).toBe(false);

    expect(isReasoningOptionSupportedByApiFormat(
      "openai-chat-completions",
      { kind: "custom_effort", value: "provider-defined" },
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "openai-chat-completions",
      { kind: "effort", value: "max" },
      "gpt-5.6",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "openai-chat-completions",
      { kind: "effort", value: "max" },
      "gpt-5.6-terra",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "openai-chat-completions",
      { kind: "effort", value: "max" },
      "legacy-model",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "openai-responses",
      { kind: "effort", value: "minimal" },
      "legacy-model",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "openai-responses",
      { kind: "effort", value: "minimal" },
      "gpt-5.6",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "anthropic-messages",
      { kind: "custom_effort", value: "provider-defined" },
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "google-gemini",
      { kind: "custom_effort", value: "provider-defined" },
    )).toBe(false);
    expect(isReasoningOptionSupportedByApiFormat(
      "google-gemini",
      { kind: "effort", value: "high" },
      "gemini-3.1-pro-preview",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "google-gemini",
      { kind: "token_budget", value: 4_096 },
      "gemini-3.1-pro-preview",
    )).toBe(true);
    expect(isReasoningOptionSupportedByApiFormat(
      "google-gemini",
      { kind: "effort", value: "high" },
      "gemini-2.5-pro",
    )).toBe(true);

    expect(() =>
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "openai-chat-completions",
        baseUrl: "https://example.test/v1",
        models: [{
          contextWindow: 128000,
          displayName: "gpt-5.6",
          modelId: "gpt-5.6",
          reasoningOptions: [{ kind: "effort", value: "xhigh" }]
        }],
        providerName: "测试供应商"
      })
    ).not.toThrow();

    expect(() =>
      saveModelConfigurationInputSchema.parse({
        apiKey: "key",
        apiFormat: "anthropic-messages",
        baseUrl: "https://api.anthropic.com/v1",
        models: [{
          contextWindow: 200000,
          displayName: "Claude Sonnet",
          modelId: "claude-sonnet",
          reasoningOptions: [{ kind: "effort", value: "high" }]
        }],
        providerName: "Anthropic"
      })
    ).not.toThrow();
  });

  it("validates a global default model selection separately", () => {
    expect(
      setDefaultModelInputSchema.parse({
        modelId: "gpt-5.6",
        providerId: "00000000-0000-4000-8000-000000000001"
      })
    ).toMatchObject({ modelId: "gpt-5.6" });
  });

  it("rejects project paths that could leave the authorized root", () => {
    expect(() =>
      listProjectEntriesInputSchema.parse({
        directoryPath: "../outside",
        projectId: "00000000-0000-4000-8000-000000000001"
      })
    ).toThrow();
    expect(() =>
      listProjectEntriesInputSchema.parse({
        directoryPath: "src\\main",
        projectId: "00000000-0000-4000-8000-000000000001"
      })
    ).toThrow();
  });
});


describe("GPT reasoning summary identity", () => {
  it.each(["gpt-5.6-terra", "gpt-6-sol", "gpt-6.1-sol", "openai/gpt-6-astra", " GPT-6.1-SOL "])("recognizes %s", modelId => {
    expect(isGptReasoningSummaryModel(modelId)).toBe(true);
  });
  it.each(["gpt-oss-120b", "deepseek-reasoner", "qwen3", "my-gpt-6-proxy"])("does not infer summaries for %s", modelId => {
    expect(isGptReasoningSummaryModel(modelId)).toBe(false);
  });
});

it("validates side task progress and reads legacy tasks without a delegation state", () => {
  const task = { title: "检查", id: "00000000-0000-4000-8000-000000000002", status: "running" };
  const delegation = { status: "retrying", attempt: 1, maxAttempts: 5 };
  const child = { ...task, delegatedConversationId: "00000000-0000-4000-8000-000000000003" };
  expect(conversationTaskSchema.safeParse(task).success).toBe(true);
  expect(conversationTaskSchema.safeParse({ ...task, delegation }).success).toBe(false);
  expect(conversationTaskSchema.safeParse({ ...child, delegation }).success).toBe(true);
  expect(conversationTaskSchema.safeParse({ ...child, delegation: { ...delegation, attempt: 6 } }).success).toBe(false);
  expect(conversationTaskSchema.safeParse({ ...child, delegation: { status: "returned" } }).success).toBe(false);
});
