import { randomUUID } from "node:crypto";

import type { AgentError } from "@agent/protocol";
import type { z } from "zod";

import {
  createAbortError,
  modelToolParameters,
  parseToolArguments,
  parseValidatedToolArguments,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import { getToolValidationOptions } from "../tools/tool-manual-catalog.js";
import { browserScreenshotAttachment } from "../tools/browser-screenshot-attachment.js";
import type { ToolExecution, ToolExecutionResult } from "../tools/project-tool-registry.js";
import type { WorkspaceBrowserTabPort } from "../tools/workspace-browser-tab-controller.js";
import type {
  ManagedBrowserAutomationPort,
  ManagedBrowserInteraction,
  ManagedBrowserObservation,
} from "../windows/managed-browser-controller.js";
import { BrowserTabGroupStore } from "./browser-tab-group-store.js";
import {
  BROWSER_TOOL_NAMES,
  browserControlArgumentsSchema,
  browserCreateGroupArgumentsSchema,
  browserFillText,
  browserGroupReferenceArgumentsSchema,
  browserGroupTabsArgumentsSchema,
  browserInteractionFor,
  browserInteractionPermissionPattern,
  browserNavigateArgumentsSchema,
  browserOpenArgumentsSchema,
  browserReferenceArgumentsSchema,
  browserUpdateGroupArgumentsSchema,
  browserWaitArgumentsSchema,
  browserWaitMatches,
  getBrowserToolExecutionPolicy,
} from "./browser-tool-schemas.js";

class BrowserTabUnavailableError extends Error implements AgentError {
  public readonly code = "ARTIFACT_NOT_FOUND";
  public readonly id = randomUUID();
  public readonly retryable = false;

  public constructor() {
    super('该标签页在当前对话中已不可用。请调用 browser_control(action="list") 获取当前可用的标签页 ID。');
  }
}

export const BROWSER_PLUGIN_ID = "agent.browser";
export { BROWSER_TOOL_NAMES, getBrowserToolExecutionPolicy };

type OwnedBrowser = {
  background: boolean;
  conversationId: string;
  projectId: string;
};

/**
 * First-party browser plugin. It is deliberately a separate tool group so
 * browser navigation state, element references and lifecycle do not leak into
 * the general file/command tool registry. It exposes controlled DOM actions,
 * not arbitrary page JavaScript.
 */
export class BrowserToolPlugin {
  private readonly browsers = new Map<string, OwnedBrowser>();
  private readonly groups = new BrowserTabGroupStore(BROWSER_TOOL_NAMES.control);

  public constructor(
    private readonly browser: ManagedBrowserAutomationPort,
    private readonly workspaceTabs: WorkspaceBrowserTabPort,
  ) {}

  public async reveal(conversationId: string, browserId: string, signal: AbortSignal) {
    const owner = this.browsers.get(browserId);
    if (!owner || owner.conversationId !== conversationId) throw new BrowserTabUnavailableError();
    await this.workspaceTabs.open({ conversationId, projectId: owner.projectId, requestedName: null,
      session: this.browser.getSession({ sessionId: browserId }), signal });
    owner.background = false;
    this.syncWorkspaceGroups(conversationId);
  }

  public getDefinitions(): readonly ModelToolDefinition[] {
    return [
      {
        description: "Use only when tools/files/API/terminal cannot suffice and web rendering or DOM is required. Prefer this over local_browser_control unless an external session or explicit preference is required. Never escalate a browser task to computer_use. Operate this conversation's HTTP/HTTPS browser. Load browser-use for action details. When the user wants to open a site, inspect the page themselves, or keep the result open, open with background=false (or call show) and leave it open when done. Use open with background=true only for internal/background checks the user does not need to see, and close only those temporary background tabs when done. For multi-tab tasks, organize tabs into Chrome-style groups via create_group or open(groupTitle|groupId), and after completing the task ask or check whether to keep tabs or clean them up with close_group/close_tabs. Reuse browserId; list only to recover unknown IDs. observe returns DOM references AND screenshot by default. Prefer includeScreenshot=false for forms and routine state checks; screenshot returns pixels alone, without a preliminary observe or duplicate image.",
        name: BROWSER_TOOL_NAMES.control,
        parameters: modelToolParameters(browserControlArgumentsSchema),
      },
    ];
  }

  public async execute(input: {
    conversationId: string;
    projectId: string | undefined;
    rawArguments: string;
    signal: AbortSignal;
    toolName: string;
  }): Promise<ToolExecution> {
    try {
      if (input.projectId === undefined) throw new Error("A project workspace is required for the browser plugin.");
      const projectInput = { ...input, projectId: input.projectId };
      switch (input.toolName) {
        case BROWSER_TOOL_NAMES.control:
          return await this.executeControl(projectInput);
        case BROWSER_TOOL_NAMES.open:
          return this.prepareOpen(projectInput);
        case BROWSER_TOOL_NAMES.observe:
          return await this.observe(projectInput);
        case BROWSER_TOOL_NAMES.navigate:
          return this.prepareNavigate(projectInput);
        case BROWSER_TOOL_NAMES.click:
          return this.prepareInteraction(projectInput, "click");
        case BROWSER_TOOL_NAMES.fill:
          return this.prepareInteraction(projectInput, "fill");
        case BROWSER_TOOL_NAMES.select:
          return this.prepareInteraction(projectInput, "select");
        case BROWSER_TOOL_NAMES.key:
          return this.prepareInteraction(projectInput, "key");
        case BROWSER_TOOL_NAMES.scroll:
          return this.prepareInteraction(projectInput, "scroll");
        case BROWSER_TOOL_NAMES.wait:
          return await this.wait(projectInput);
        case BROWSER_TOOL_NAMES.close:
          return this.prepareClose(projectInput);
        default:
          throw new Error(`Unsupported browser plugin tool: ${input.toolName}`);
      }
    } catch (error) {
      if (input.signal.aborted) throw error;
      return { content: toolErrorContent(error, `tool:${input.toolName}`), isError: true, kind: "completed" };
    }
  }

  private async executeControl(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }): Promise<ToolExecution> {
    const arguments_ = parseValidatedToolArguments(
      browserControlArgumentsSchema,
      input.rawArguments,
      getToolValidationOptions(BROWSER_TOOL_NAMES.control),
    );
    const forwarded = (value: Record<string, unknown>): typeof input => ({
      ...input,
      rawArguments: JSON.stringify(value),
    });
    switch (arguments_.action) {
      case "open":
        return this.prepareOpen(forwarded({
          background: arguments_.background,
          groupColor: arguments_.groupColor,
          groupId: arguments_.groupId ?? undefined,
          groupTitle: arguments_.groupTitle,
          height: arguments_.height,
          name: arguments_.name,
          url: arguments_.url,
          width: arguments_.width,
        }));
      case "list":
        return this.list(input.conversationId, input.projectId);
      case "show": {
        const target = browserReferenceArgumentsSchema.parse({ browserId: arguments_.browserId });
        this.requireOwnedBrowser(input.conversationId, input.projectId, target.browserId);
        return this.approvedAction(`show ${target.browserId}`, "The user rejected showing this browser tab.", async () => {
          this.requireOwnedBrowser(input.conversationId, input.projectId, target.browserId);
          const session = this.browser.getSession({ sessionId: target.browserId });
          await this.workspaceTabs.open({ conversationId: input.conversationId, projectId: input.projectId,
            requestedName: null, session, signal: input.signal });
          const owned = this.browsers.get(target.browserId);
          if (owned !== undefined) owned.background = false;
          this.syncWorkspaceGroups(input.conversationId);
          return this.success({ browserId: target.browserId, shown: true });
        });
      }
      case "close_tabs":
        return this.prepareCloseTabs(input, arguments_.browserIds, arguments_.exceptBrowserIds);
      case "create_group":
        return this.createGroup(input.conversationId, input.projectId, {
          browserIds: arguments_.browserIds,
          collapsed: arguments_.collapsed,
          color: arguments_.groupColor,
          title: arguments_.groupTitle,
        });
      case "update_group":
        return this.updateGroup(input.conversationId, input.projectId, {
          collapsed: arguments_.collapsed,
          color: arguments_.groupColor,
          groupId: arguments_.groupId ?? undefined,
          title: arguments_.groupTitle,
        });
      case "group_tabs":
        return this.groupTabs(input.conversationId, input.projectId, {
          browserIds: arguments_.browserIds,
          groupId: arguments_.groupId ?? null,
        });
      case "close_group":
        return this.prepareCloseGroup(input, {
          groupId: arguments_.groupId ?? undefined,
          keepTabs: arguments_.keepTabs,
        });
      case "observe":
        return this.observe(forwarded({ browserId: arguments_.browserId }), arguments_.includeScreenshot);
      case "screenshot":
        return this.screenshot(forwarded({ browserId: arguments_.browserId }));
      case "navigate":
        return this.prepareNavigate(forwarded({ browserId: arguments_.browserId, url: arguments_.url }));
      case "back":
      case "forward":
      case "reload":
      case "stop":
        return this.prepareNavigationCommand(
          forwarded({ browserId: arguments_.browserId }),
          arguments_.action,
        );
      case "click":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          button: arguments_.button,
          clickCount: arguments_.clickCount,
          elementId: arguments_.elementId,
          x: arguments_.x,
          y: arguments_.y,
        }), "click");
      case "move":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          elementId: arguments_.elementId,
          x: arguments_.x,
          y: arguments_.y,
        }), "move");
      case "mouse_down":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          button: arguments_.button,
          x: arguments_.x,
          y: arguments_.y,
        }), "mouseDown");
      case "mouse_up":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          button: arguments_.button,
          x: arguments_.x,
          y: arguments_.y,
        }), "mouseUp");
      case "drag":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          button: arguments_.button,
          path: arguments_.path,
          smooth: arguments_.smooth,
        }), "drag");
      case "fill":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          elementId: arguments_.elementId,
          text: browserFillText(arguments_),
        }), "fill");
      case "type":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          text: arguments_.text,
        }), "type");
      case "select":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          elementId: arguments_.elementId,
          value: arguments_.value,
        }), "select");
      case "key":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          key: arguments_.key,
          modifiers: arguments_.modifiers,
        }), "key");
      case "scroll":
        return this.prepareInteraction(forwarded({
          browserId: arguments_.browserId,
          deltaX: arguments_.deltaX ?? 0,
          deltaY: arguments_.deltaY,
          x: arguments_.x,
          y: arguments_.y,
        }), "scroll");
      case "wait":
        return this.wait(forwarded({
          browserId: arguments_.browserId,
          text: arguments_.text,
          timeoutMs: arguments_.timeoutMs ?? 1_000,
          urlIncludes: arguments_.urlIncludes,
        }));
      case "close":
        return this.prepareClose(forwarded({ browserId: arguments_.browserId }));
    }
  }

  private prepareOpen(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }): ToolExecution {
    const arguments_ = parseValidatedToolArguments(browserOpenArgumentsSchema, input.rawArguments, getToolValidationOptions(BROWSER_TOOL_NAMES.open));
    if (arguments_.groupId !== undefined) {
      this.groups.getGroup(input.conversationId, input.projectId, arguments_.groupId);
    }
    return this.approvedAction(
      `open ${arguments_.url}`,
      "The user rejected opening this browser page.",
      () => this.open(input, arguments_),
    );
  }

  private async open(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }, arguments_: z.infer<typeof browserOpenArgumentsSchema>): Promise<ToolExecutionResult> {
    input.signal.throwIfAborted();
    if (arguments_.groupId !== undefined) {
      this.groups.getGroup(input.conversationId, input.projectId, arguments_.groupId);
    }
    const session = await this.browser.open({ url: arguments_.url }, arguments_.background
      ? { background: { width: arguments_.width ?? 1280, height: arguments_.height ?? 800 }, signal: input.signal }
      : undefined);
    try {
      input.signal.throwIfAborted();
      const tab = await this.workspaceTabs.open({
        background: arguments_.background,
        conversationId: input.conversationId,
        projectId: input.projectId,
        requestedName: arguments_.name ?? null,
        session,
        signal: input.signal,
      });
      this.browsers.set(session.sessionId, {
        background: arguments_.background,
        conversationId: input.conversationId,
        projectId: input.projectId,
      });
      const group = this.groups.resolveOrCreateForOpen({
        browserId: session.sessionId,
        conversationId: input.conversationId,
        ...(arguments_.groupColor === undefined ? {} : { groupColor: arguments_.groupColor }),
        ...(arguments_.groupId === undefined ? {} : { groupId: arguments_.groupId }),
        ...(arguments_.groupTitle === undefined ? {} : { groupTitle: arguments_.groupTitle }),
        projectId: input.projectId,
      });
      if (group !== null) this.syncWorkspaceGroups(input.conversationId);
      if (session.navigationError) return this.navigationFailure(session.sessionId, session.navigationError.code);
      return this.success({
        browserId: session.sessionId,
        background: arguments_.background,
        ...(group === null ? {} : { group }),
        nameAdjusted: tab.requestedName !== null && tab.requestedName !== tab.resolvedName,
        requestedName: tab.requestedName,
        resolvedName: tab.resolvedName,
        title: session.title,
        url: session.url,
      });
    } catch (error) {
      this.browser.close({ sessionId: session.sessionId });
      throw error;
    }
  }

  private async observe(input: { conversationId: string; projectId: string; rawArguments: string }, includeScreenshot = true): Promise<ToolExecution> {
    const arguments_ = parseValidatedToolArguments(browserReferenceArgumentsSchema, input.rawArguments, getToolValidationOptions(BROWSER_TOOL_NAMES.observe));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    const observation = await this.browser.observe({ sessionId: arguments_.browserId });
    if (!includeScreenshot) return this.success({ ...observation, browserId: arguments_.browserId });
    return this.screenshot(input, observation);
  }

  private list(conversationId: string, projectId: string): ToolExecutionResult {
    this.adoptConversationTabs(conversationId, projectId);
    const sessions = [...this.browsers.entries()].flatMap(([browserId, owner]) => {
      if (owner.conversationId !== conversationId || owner.projectId !== projectId) return [];
      try {
        return [{ ...this.browser.getSession({ sessionId: browserId }), browserId, background: owner.background }];
      } catch {
        this.browsers.delete(browserId);
        return [];
      }
    });
    const liveIds = new Set(sessions.map((session) => session.browserId));
    if (this.groups.pruneDeadTabs(conversationId, projectId, liveIds)) {
      this.syncWorkspaceGroups(conversationId);
    }
    const enrichedSessions = sessions.map((session) => ({
      ...session,
      groupId: this.groups.getGroupIdForTab(session.browserId) ?? null,
    }));
    return this.success({
      groups: this.groups.listGroups(conversationId, projectId),
      sessions: enrichedSessions,
    });
  }

  private async screenshot(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
  }, observation?: ManagedBrowserObservation): Promise<ToolExecutionResult> {
    const arguments_ = parseValidatedToolArguments(browserReferenceArgumentsSchema, input.rawArguments, getToolValidationOptions("browser_screenshot"));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    const snapshot = await this.browser.capture({ sessionId: arguments_.browserId });
    return {
      content: JSON.stringify({
        ok: true,
        value: {
          ...observation,
          browserId: arguments_.browserId,
          coordinateSpace: "screenshot_css_pixels",
          height: snapshot.height,
          mimeType: snapshot.mimeType,
          width: snapshot.width,
        },
      }),
      isError: false,
      kind: "completed",
      modelAttachments: [browserScreenshotAttachment(snapshot, `browser-${arguments_.browserId}.jpg`)],
    };
  }

  private prepareNavigate(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
  }): ToolExecution {
    const arguments_ = parseValidatedToolArguments(browserNavigateArgumentsSchema, input.rawArguments, getToolValidationOptions(BROWSER_TOOL_NAMES.navigate));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    return this.approvedAction(
      `navigate ${arguments_.url}`,
      "The user rejected this browser navigation.",
      () => this.navigate(arguments_),
    );
  }

  private async navigate(
    arguments_: z.infer<typeof browserNavigateArgumentsSchema>,
  ): Promise<ToolExecutionResult> {
    await this.browser.navigate({ sessionId: arguments_.browserId, url: arguments_.url });
    const session = this.browser.getSession({ sessionId: arguments_.browserId });
    if (session.navigationError) return this.navigationFailure(session.sessionId, session.navigationError.code);
    return this.success({
      browserId: arguments_.browserId,
      navigated: true,
      title: session.title,
      url: session.url,
    });
  }

  private prepareNavigationCommand(
    input: { conversationId: string; projectId: string; rawArguments: string },
    action: "back" | "forward" | "reload" | "stop",
  ): ToolExecution {
    const arguments_ = parseValidatedToolArguments(browserReferenceArgumentsSchema, input.rawArguments, getToolValidationOptions(action));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    return this.approvedAction(
      action,
      `The user rejected browser action ${action}.`,
      async () => {
        const reference = { sessionId: arguments_.browserId };
        if (action === "back") this.browser.back(reference);
        else if (action === "forward") this.browser.forward(reference);
        else if (action === "reload") await this.browser.reload(reference);
        else this.browser.stop(reference);
        return this.success({ browserId: arguments_.browserId, performed: action });
      },
    );
  }

  private prepareInteraction(
    input: { conversationId: string; projectId: string; rawArguments: string },
    kind: ManagedBrowserInteraction["kind"],
  ): ToolExecution {
    const rawArguments = parseToolArguments(input.rawArguments);
    const interaction = browserInteractionFor(kind, rawArguments);
    this.requireOwnedBrowser(input.conversationId, input.projectId, interaction.browserId);
    const { browserId, ...action } = interaction;
    return this.approvedAction(
      browserInteractionPermissionPattern(action),
      "The user rejected this browser interaction.",
      () => this.interact(browserId, action),
    );
  }

  private async interact(
    browserId: string,
    action: ManagedBrowserInteraction,
  ): Promise<ToolExecutionResult> {
    await this.browser.interact({ sessionId: browserId, ...action });
    return this.success({ browserId, performed: action.kind });
  }

  private async wait(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }): Promise<ToolExecution> {
    const arguments_ = parseValidatedToolArguments(browserWaitArgumentsSchema, input.rawArguments, getToolValidationOptions(BROWSER_TOOL_NAMES.wait));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    const hasCondition = arguments_.text !== undefined || arguments_.urlIncludes !== undefined;
    const deadline = Date.now() + arguments_.timeoutMs;
    if (!hasCondition) await waitFor(arguments_.timeoutMs, input.signal);
    let observation = await this.browser.observe({ sessionId: arguments_.browserId });
    while (hasCondition && !browserWaitMatches(observation, arguments_)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error("Browser wait timed out before the requested condition was visible.");
      }
      await waitFor(Math.min(250, remaining), input.signal);
      observation = await this.browser.observe({ sessionId: arguments_.browserId });
    }
    return this.success({ browserId: arguments_.browserId, title: observation.title, url: observation.url });
  }

  private prepareClose(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
  }): ToolExecution {
    const arguments_ = parseValidatedToolArguments(browserReferenceArgumentsSchema, input.rawArguments, getToolValidationOptions(BROWSER_TOOL_NAMES.close));
    this.requireOwnedBrowser(input.conversationId, input.projectId, arguments_.browserId);
    return this.approvedAction(
      "close",
      "The user rejected closing this browser tab.",
      () => Promise.resolve(this.close(input, arguments_)),
    );
  }

  private close(
    input: { conversationId: string },
    arguments_: z.infer<typeof browserReferenceArgumentsSchema>,
    options?: { deferGroupSync?: boolean; skipGroupTabRemoval?: boolean },
  ): ToolExecutionResult {
    this.workspaceTabs.close({
      conversationId: input.conversationId,
      sessionId: arguments_.browserId,
    });
    this.browser.close({ sessionId: arguments_.browserId });
    this.browsers.delete(arguments_.browserId);
    if (options?.skipGroupTabRemoval !== true) {
      const removedFromGroup = this.groups.removeTab(arguments_.browserId, { pruneIfEmpty: true });
      if (options?.deferGroupSync !== true && removedFromGroup !== null) {
        this.syncWorkspaceGroups(input.conversationId);
      }
    }
    return this.success({ browserId: arguments_.browserId, closed: true });
  }

  public closeBackground(conversationId: string): void {
    let groupChanged = false;
    for (const [browserId, owner] of this.browsers) {
      if (owner.background && owner.conversationId === conversationId) {
        this.workspaceTabs.close({ conversationId, sessionId: browserId });
        this.browser.close({ sessionId: browserId });
        this.browsers.delete(browserId);
        groupChanged = this.groups.removeTab(browserId, { pruneIfEmpty: true }) !== null || groupChanged;
      }
    }
    if (groupChanged) this.syncWorkspaceGroups(conversationId);
  }

  private requireOwnedBrowser(conversationId: string, projectId: string, browserId: string): void {
    this.adoptConversationTabs(conversationId, projectId);
    const browser = this.browsers.get(browserId);
    if (browser === undefined || browser.conversationId !== conversationId || browser.projectId !== projectId) {
      throw new BrowserTabUnavailableError();
    }
  }

  private adoptConversationTabs(conversationId: string, projectId: string): void {
    for (const session of this.browser.listForConversation?.(conversationId) ?? []) {
      if (!this.browsers.has(session.sessionId)) this.browsers.set(session.sessionId, { background: false, conversationId, projectId });
    }
  }

  private prepareCloseTabs(input: { conversationId: string; projectId: string }, selected?: string[], except?: string[]): ToolExecution {
    if (selected !== undefined && except !== undefined) throw new Error("Use browserIds or exceptBrowserIds, not both.");
    this.list(input.conversationId, input.projectId);
    for (const id of selected ?? except ?? []) this.requireOwnedBrowser(input.conversationId, input.projectId, id);
    const ids = selected ?? [...this.browsers.entries()]
      .filter(([id, owner]) => owner.conversationId === input.conversationId && owner.projectId === input.projectId && !except?.includes(id))
      .map(([id]) => id);
    const targets = [...new Set(ids)];
    return this.approvedAction(`close_tabs ${targets.join(" ")}`, "The user rejected closing these browser tabs.", () => {
      const closedBrowserIds: string[] = [];
      for (const browserId of targets) {
        if (!this.browsers.has(browserId)) continue;
        this.requireOwnedBrowser(input.conversationId, input.projectId, browserId);
        this.close(input, { browserId }, { deferGroupSync: true });
        closedBrowserIds.push(browserId);
      }
      if (closedBrowserIds.length > 0) this.syncWorkspaceGroups(input.conversationId);
      return Promise.resolve(this.success({ closedBrowserIds }));
    });
  }

  private createGroup(conversationId: string, projectId: string, rawInput: unknown): ToolExecutionResult {
    const parsed = browserCreateGroupArgumentsSchema.parse(rawInput);
    for (const browserId of parsed.browserIds ?? []) this.requireOwnedBrowser(conversationId, projectId, browserId);
    const group = this.groups.createGroup({
      ...(parsed.browserIds === undefined ? {} : { tabIds: parsed.browserIds }),
      ...(parsed.collapsed === undefined ? {} : { collapsed: parsed.collapsed }),
      ...(parsed.color === undefined ? {} : { color: parsed.color }),
      conversationId,
      projectId,
      ...(parsed.title === undefined ? {} : { title: parsed.title }),
    });
    this.syncWorkspaceGroups(conversationId);
    return this.success({ group });
  }

  private updateGroup(conversationId: string, projectId: string, rawInput: unknown): ToolExecutionResult {
    const parsed = browserUpdateGroupArgumentsSchema.parse(rawInput);
    const group = this.groups.updateGroup({
      ...(parsed.collapsed === undefined ? {} : { collapsed: parsed.collapsed }),
      ...(parsed.color === undefined ? {} : { color: parsed.color }),
      conversationId,
      groupId: parsed.groupId,
      projectId,
      ...(parsed.title === undefined ? {} : { title: parsed.title }),
    });
    this.syncWorkspaceGroups(conversationId);
    return this.success({ group });
  }

  private groupTabs(conversationId: string, projectId: string, rawInput: unknown): ToolExecutionResult {
    const parsed = browserGroupTabsArgumentsSchema.parse(rawInput);
    for (const browserId of parsed.browserIds) this.requireOwnedBrowser(conversationId, projectId, browserId);
    const group = this.groups.assignTabs({
      conversationId,
      groupId: parsed.groupId,
      projectId,
      tabIds: parsed.browserIds,
    });
    this.syncWorkspaceGroups(conversationId);
    return this.success(group === null ? { browserIds: parsed.browserIds, ungrouped: true } : { group });
  }

  private prepareCloseGroup(
    input: { conversationId: string; projectId: string },
    rawInput: unknown,
  ): ToolExecution {
    const { groupId, keepTabs } = browserGroupReferenceArgumentsSchema.parse(rawInput);
    const existing = this.groups.getGroup(input.conversationId, input.projectId, groupId);
    if (keepTabs) {
      this.groups.removeGroup(input.conversationId, input.projectId, groupId);
      this.syncWorkspaceGroups(input.conversationId);
      return this.success({
        closedBrowserIds: [],
        closedGroup: true,
        groupId,
        keepTabs: true,
        keptBrowserIds: existing.tabIds,
      });
    }
    return this.approvedAction(`close_group ${groupId}`, "The user rejected closing this browser tab group.", () => {
      this.adoptConversationTabs(input.conversationId, input.projectId);
      const tabIds = this.groups.getTabIdsInGroup(input.conversationId, input.projectId, groupId);
      const closedBrowserIds: string[] = [];
      for (const browserId of tabIds) {
        if (!this.browsers.has(browserId)) continue;
        this.close(input, { browserId }, { deferGroupSync: true, skipGroupTabRemoval: true });
        closedBrowserIds.push(browserId);
      }
      this.groups.removeGroup(input.conversationId, input.projectId, groupId);
      this.syncWorkspaceGroups(input.conversationId);
      return Promise.resolve(this.success({ closedBrowserIds, closedGroup: true, groupId, keepTabs: false }));
    });
  }

  private syncWorkspaceGroups(conversationId: string): void {
    this.workspaceTabs.syncGroups?.({ conversationId, groups: this.groups.snapshotForSync(conversationId) });
  }

  private approvedAction(
    pattern: string,
    rejectionMessage: string,
    execute: () => Promise<ToolExecutionResult>,
  ): ToolExecution {
    return {
      action: {
        execute,
        pattern,
        permissionTool: "browser_control",
        rejectionMessage,
        rejectionValue: { status: "rejected" },
      },
      content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }),
      isError: false,
      kind: "approved_action",
    };
  }

  private navigationFailure(browserId: string, code: string): ToolExecutionResult {
    return {
      kind: "completed",
      content: toolErrorContent(new Error(`net::${code}`), "tool:browser_control", { value: { browserId, navigated: false } }),
      isError: true,
    };
  }

  private success(value: unknown): ToolExecutionResult {
    return { content: JSON.stringify({ ok: true, value }), isError: false, kind: "completed" };
  }
}

function waitFor(timeoutMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, timeoutMs);
    const onAbort = (): void => {
      clearTimeout(timeout);
      reject(createAbortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
