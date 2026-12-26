import { randomUUID } from "node:crypto";
import type { LocalBrowserCdpPluginConfig } from "@agent/protocol";
import {
  browserTabGroupColorSchema,
  LOCAL_BROWSER_CDP_PLUGIN_ID,
  LOCAL_BROWSER_CDP_SKILL_ID,
} from "@agent/protocol";
import { z } from "zod";
import {
  createAbortError,
  modelToolParameters,
  parseToolArguments,
  parseValidatedToolArguments,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import { CertificateWaitError, type BrowserWaitContext } from "../windows/external-browser/browser-certificate-waits.js";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { browserScreenshotAttachment } from "../tools/browser-screenshot-attachment.js";
import type { ToolExecution, ToolExecutionResult } from "../tools/project-tool-registry.js";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";
import type { ToolHandlerExecutionContext } from "../tools/tool-handler-registry.js";
import { getToolValidationOptions } from "../tools/tool-manual-catalog.js";
import {
  ExternalBrowserController,
  ExternalBrowserError,
} from "../windows/external-browser/external-browser-controller.js";
import { BrowserTabGroupStore } from "./browser-tab-group-store.js";
import { browserFillText } from "./browser-tool-schemas.js";
import type { AgentToolPlugin } from "./tool-plugin.js";

const TOOL_NAME = "local_browser_control";
const LOCAL_BROWSER_SKILL_EXITS = new Set(["status", "list", "stop", "close", "close_tabs", "close_group"]);

const externalBrowserIdSchema = z.string().trim().regex(/^ext:[A-Za-z0-9._-]{4,128}$/u);
const externalGroupIdSchema = z.string().uuid();

const pointFields = {
  x: z.number().int().min(0).max(50_000),
  y: z.number().int().min(0).max(50_000),
} as const;

const localBrowserArgumentsSchema = z.object({
  action: z.enum([
    "status", "open", "list", "observe", "screenshot", "navigate", "back", "forward", "reload", "stop",
    "click", "move", "mouse_down", "mouse_up", "drag", "fill", "select", "type", "key", "scroll",
    "wait", "close", "close_tabs", "create_group", "update_group", "group_tabs", "close_group",
  ]),
  browser: z.enum(["auto", "edge", "chrome", "brave"]).optional(),
  browserId: externalBrowserIdSchema.optional(),
  browserIds: z.array(externalBrowserIdSchema).min(1).max(32).optional(),
  button: z.enum(["left", "middle", "right"]).default("left"),
  clickCount: z.union([z.literal(1), z.literal(2)]).default(1),
  collapsed: z.boolean().optional(),
  deltaX: z.number().int().min(-20_000).max(20_000).default(0),
  deltaY: z.number().int().min(-20_000).max(20_000).optional(),
  elementId: z.string().trim().min(1).max(120).optional(),
  exceptBrowserIds: z.array(externalBrowserIdSchema).min(1).max(32).optional(),
  groupColor: browserTabGroupColorSchema.optional(),
  groupId: externalGroupIdSchema.nullable().optional(),
  groupTitle: z.string().trim().max(80).optional(),
  includeScreenshot: z.boolean().optional()
    .describe("For observe, false returns the DOM without pixels for form filling and checking state. Default true."),
  keepTabs: z.boolean().optional(),
  key: z.string().trim().min(1).max(64).optional(),
  modifiers: z.array(z.enum(["alt", "control", "meta", "shift"])).max(4).default([]),
  path: z.array(z.object(pointFields).strict()).min(2).max(100).optional(),
  smooth: z.boolean().optional(),
  text: z.string().max(32_000).optional()
    .describe("For fill, replacement text (explicit empty string clears). For type, inserted text. For wait, expected visible text."),
  timeoutMs: z.number().int().min(100).max(30_000).default(1_000),
  url: z.string().trim().min(1).max(8_192).optional(),
  urlIncludes: z.string().trim().min(1).max(2_000).optional(),
  value: z.string().max(4_000).optional()
    .describe("Option value or unique label for select. For fill prefer text, or provide value alone as an alias."),
  x: pointFields.x.optional(),
  y: pointFields.y.optional(),
}).strict();

/** External browser reads refresh target DOM refs per tab, so distinct ext:<targetId> tabs can read in parallel. */
export function getLocalBrowserToolExecutionPolicy(toolName: string, rawArguments: string): ToolExecutionPolicy {
  if (toolName === TOOL_NAME) {
    try {
      const { action, browserId } = parseToolArguments(rawArguments);
      if (action === "observe" || action === "screenshot") {
        const tab = externalBrowserIdSchema.safeParse(browserId);
        if (tab.success) {
          return { kind: "parallel", group: "read", resourceKey: "local-browser:" + tab.data };
        }
      }
    } catch {
      // Keep malformed calls on the normal validation path.
    }
  }
  return { kind: "serial" };
}

function requireValue<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required ${field}.`);
  return value;
}

function waitFor(timeoutMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timeout);
      reject(createAbortError(signal));
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function mapExternalErrorToAgentCode(error: ExternalBrowserError) {
  switch (error.code) {
    case "EXTERNAL_BROWSER_TAB_NOT_FOUND":
      return "ARTIFACT_NOT_FOUND" as const;
    case "EXTERNAL_BROWSER_NOT_FOUND":
      return "CAPABILITY_UNAVAILABLE" as const;
    case "EXTERNAL_BROWSER_INVALID_URL":
      return "VALIDATION_FAILED" as const;
    case "EXTERNAL_BROWSER_CDP_UNREACHABLE":
    case "EXTERNAL_BROWSER_LAUNCH_FAILED":
      return "PROCESS_FAILED" as const;
  }
}

function formatControllerError(error: unknown): ToolExecutionResult {
  if (error instanceof CertificateWaitError) {
    return { kind: "completed", isError: true, content: JSON.stringify({
      ok: false, code: error.browserCode, error: error.message,
      value: { browserId: error.browserId, navigated: false, surface: "external_cdp" },
    }) };
  }
  if (error instanceof ExternalBrowserError) {
    return {
      content: JSON.stringify({
        agentError: {
          code: mapExternalErrorToAgentCode(error),
          id: randomUUID(),
          message: error.message,
          retryable: false,
        },
        ok: false,
        code: error.code,
        error: error.message,
        ...(error.code === "EXTERNAL_BROWSER_NOT_FOUND"
          ? {
              fallbackSuggestion:
                "未在本机找到 Chromium 外部浏览器；可在「设置 -> 插件 -> 本机浏览器控制」填写自定义路径，或改用 Aster 内置侧边浏览器 `browser_control`。",
            }
          : {}),
      }),
      isError: true,
      kind: "completed",
    };
  }
  return {
    content: toolErrorContent(error, `tool:${TOOL_NAME}`),
    isError: true,
    kind: "completed",
  };
}

export type LocalBrowserToolPluginDeps = {
  readonly controller: ExternalBrowserController;
  readonly getConfig: () => LocalBrowserCdpPluginConfig;
  readonly isAvailable: () => boolean;
  readonly onBrowserWait?: (input: { conversationId: string; runId: string; host: string;
    reason: "certificate" | "loading" | "done" }) => void;
};

/** Creates the optional marketplace AgentToolPlugin that controls installed Edge/Chrome/Brave via CDP. */
export function createLocalBrowserToolPlugin<
  TContext extends ToolHandlerExecutionContext = RuntimeToolContext,
>(
  deps: LocalBrowserToolPluginDeps,
): AgentToolPlugin<TContext> {
  const groups = new BrowserTabGroupStore(TOOL_NAME);

  const definition: ModelToolDefinition = {
    description:
      "Only for rendered web tasks requiring local login or explicit user choice, including configured preference. Prefer direct tools, files, API or terminal whenever sufficient. Never use computer_use for in-page work. Control the user's installed external desktop Chromium browser (Microsoft Edge / Google Chrome / Brave via CDP, returning `ext:<targetId>` IDs — completely separate from Aster's built-in sidebar browser `browser_control`). Automatically handles persistent external login profiles and optional untrusted/self-signed HTTPS bypass, supports cross-tab parallel observe/screenshot and logical tab groups (`create_group`/`update_group`/`group_tabs`/`close_group`), and keeps the user's browser open after completion.",
    name: TOOL_NAME,
    parameters: modelToolParameters(localBrowserArgumentsSchema),
  };

  const requireLiveExternalTabs = async (
    tabIds: readonly string[],
    signal: AbortSignal,
    preferredBrowser?: "auto" | "edge" | "chrome" | "brave",
  ): Promise<void> => {
    const listed = await deps.controller.listTabs(signal, preferredBrowser === "auto" ? undefined : preferredBrowser);
    const liveIds = new Set(listed.tabs.map((tab) => tab.browserId));
    for (const tabId of tabIds) {
      if (!listed.connected || !liveIds.has(tabId)) {
        throw new ExternalBrowserError("EXTERNAL_BROWSER_TAB_NOT_FOUND", `找不到目标外部浏览器标签页：${tabId}`);
      }
    }
  };

  const approved = (
    pattern: string,
    rejectionMessage: string,
    run: () => Promise<ToolExecutionResult>,
  ): ToolExecution => ({
    action: {
      execute: async () => {
        try {
          return await run();
        } catch (error) {
          return formatControllerError(error);
        }
      },
      pattern,
      permissionTool: TOOL_NAME,
      rejectionMessage,
      rejectionValue: { status: "rejected" },
    },
    content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }),
    isError: false,
    kind: "approved_action",
  });

  const okResult = (value: unknown): ToolExecutionResult => ({
    content: JSON.stringify({ ok: true, value }),
    isError: false,
    kind: "completed",
  });

  const executeWait = async (
    browserId: string,
    args: z.output<typeof localBrowserArgumentsSchema>,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> => {
    const deadline = Date.now() + args.timeoutMs;
    const waitText = args.text?.trim() || undefined;
    if (waitText === undefined && args.urlIncludes === undefined) {
      await waitFor(Math.min(args.timeoutMs, 5_000), signal);
      return okResult({ browserId, matched: true, waitedMs: Math.min(args.timeoutMs, 5_000) });
    }
    let lastObs = await deps.controller.observeDom(browserId, signal, false);
    while (
      !(
        (waitText === undefined || lastObs.text.includes(waitText))
        && (args.urlIncludes === undefined || lastObs.url.includes(args.urlIncludes))
      )
      && Date.now() < deadline
    ) {
      await waitFor(Math.min(250, Math.max(10, deadline - Date.now())), signal);
      lastObs = await deps.controller.observeDom(browserId, signal, false);
    }
    const matched = (waitText === undefined || lastObs.text.includes(waitText))
      && (args.urlIncludes === undefined || lastObs.url.includes(args.urlIncludes));
    return okResult({
      browserId,
      matched,
      surface: "external_cdp",
      title: lastObs.title,
      url: lastObs.url,
    });
  };

  const executeObserveOrShot = async (
    action: "observe" | "screenshot",
    browserId: string,
    signal: AbortSignal,
    includeScreenshot = true,
  ): Promise<ToolExecutionResult> => {
    if (action === "screenshot") {
      const snapshot = await deps.controller.screenshot(browserId, signal);
      const attachment = browserScreenshotAttachment(snapshot, `local-browser-${randomUUID().slice(0, 8)}.jpg`);
      return {
        content: JSON.stringify({
          ok: true,
          value: {
            browserId,
            height: snapshot.height,
            image: { id: attachment.id, mimeType: snapshot.mimeType, name: attachment.name },
            surface: "external_cdp",
            width: snapshot.width,
          },
        }),
        isError: false,
        kind: "completed",
        modelAttachments: [attachment],
      };
    }
    if (!includeScreenshot) {
      const observation = await deps.controller.observeDom(browserId, signal);
      return okResult({ ...observation, browserId, surface: "external_cdp" });
    }
    const result = await deps.controller.observe(browserId, signal);
    const attachment = browserScreenshotAttachment(result.snapshot, `local-browser-${randomUUID().slice(0, 8)}.jpg`);
    return {
      content: JSON.stringify({
        ok: true,
        value: {
          browserId,
          browserName: result.browserName,
          elements: result.observation.elements,
          image: { id: attachment.id, mimeType: result.snapshot.mimeType, name: attachment.name },
          surface: "external_cdp",
          text: result.observation.text,
          textTruncated: result.observation.textTruncated,
          title: result.observation.title,
          url: result.observation.url,
          viewport: result.observation.viewport,
        },
      }),
      isError: false,
      kind: "completed",
      modelAttachments: [attachment],
    };
  };

  return {
    id: LOCAL_BROWSER_CDP_PLUGIN_ID,
    allowedRoles: ["conversation", "team_member", "subagent"],
    disclosure: {
      linkedSkillIds: [LOCAL_BROWSER_CDP_SKILL_ID],
      mode: "deferred",
      summary: "通过 CDP 直接控制本机已安装的外部 Edge / Chrome / Brave 浏览器（登录态保留、自动放行不受信 HTTPS；不同于内置侧边浏览器 browser_control）",
      title: "本机外部浏览器（Edge / Chrome · CDP）",
      toolkitId: "local-browser-cdp",
    },
    permissionCategory: "browser-control",
    matchesToolName: (name) => name === TOOL_NAME,
    isAvailable: () => deps.isAvailable(),
    requiredSkill: (name, rawArguments) => {
      if (name !== TOOL_NAME) return null;
      const { action } = parseToolArguments(rawArguments);
      return typeof action === "string" && LOCAL_BROWSER_SKILL_EXITS.has(action)
        ? null
        : LOCAL_BROWSER_CDP_SKILL_ID;
    },
    getPromptSummary: () => {
      if (!deps.isAvailable()) return null;
      const cfg = deps.getConfig();
      const defaultChoice = cfg.preferLocalBrowserByDefault
        ? "When the user asks to browse/open a webpage WITHOUT specifying which browser, prefer `local_browser_control` first (unless doing local project dev preview where `browser_control` fits better)."
        : "When the user asks to browse/open a webpage WITHOUT specifying which browser, keep using built-in `browser_control` by default (except for explicit user choice or required local login).";
      return [
        "# Browser Surface Routing (Built-in Sidebar vs Installed External Edge/Chrome)",
        "- `browser_control`: Operates Aster's built-in RIGHT SIDEBAR browser inside the workspace (isolated session, ideal for local app previews and light in-app browsing).",
        `- \`${TOOL_NAME}\` (target=${cfg.browserTarget}, mode=${cfg.connectionMode}, ignoreCert=${String(cfg.ignoreCertificateErrors)}, keepOpen=${String(cfg.keepOpenOnFinish)}): Operates the user's INSTALLED EXTERNAL Edge / Chrome / Brave desktop browser via native CDP (returns \`ext:...\` IDs).`,
        "- Use `local_browser_control` whenever the user says Chrome / Edge / Brave / external browser / system browser, needs their persistent external browser profile/logins. Prefer `local_browser_control` over `computer_use` for in-page Chrome/Edge interaction.",
        cfg.connectionMode === "managed"
          ? "- Managed mode runs a separate profile. Never claim it is the user's everyday Chrome. If the user specifically asks for their running session, explain that they need the existing connection mode."
          : "- Existing browser mode never launches another instance. Chrome may request user approval. Report connectionKind=current_chrome only when confirmed by status. Never inspect unrelated pages.",
        "- Certificate warnings wait for the user in the original browser tab. Never click through a warning or reopen the same URL after a timeout. Use the returned browserId to resume after the user confirms.",
        `- ${defaultChoice}`,
        "- If `local_browser_control` reports `EXTERNAL_BROWSER_NOT_FOUND`, inform the user no Chromium browser was found (and mention custom path / CDP settings), then fall back to built-in `browser_control` unless external browser was strictly required.",
      ].join("\n");
    },
    getDefinitions: () => (deps.isAvailable() ? [definition] : []),
    getExecutionPolicy: ({ toolName, rawArguments }) => getLocalBrowserToolExecutionPolicy(toolName, rawArguments),
    execute: async ({ context, rawArguments }) => {
      if (!deps.isAvailable()) {
        return {
          content: JSON.stringify({ ok: false, error: "本机浏览器控制插件未安装或未启用。" }),
          isError: true,
          kind: "completed",
        };
      }
      const args = parseValidatedToolArguments(localBrowserArgumentsSchema, rawArguments, getToolValidationOptions(TOOL_NAME));
      const { conversationId, projectId, signal } = context;
      const scopeProjectId = projectId ?? "";
      const wait: BrowserWaitContext | undefined = deps.onBrowserWait ? {
        conversationId,
        update: (host, reason) => deps.onBrowserWait?.({ conversationId, runId: context.runId, host, reason }),
      } : undefined;

      try {
        switch (args.action) {
          case "status":
            return okResult(deps.controller.getStatus());
          case "list": {
            const listed = await deps.controller.listTabs(signal, args.browser);
            if (listed.connected) {
              groups.pruneDeadTabs(conversationId, scopeProjectId, new Set(listed.tabs.map((tab) => tab.browserId)));
            }
            return okResult({
              ...listed,
              groups: groups.listGroups(conversationId, scopeProjectId),
              tabGroupScope: "logical",
              tabs: listed.tabs.map((tab) => ({
                ...tab,
                groupId: groups.getGroupIdForTab(tab.browserId) ?? null,
              })),
            });
          }
          case "observe":
            return await executeObserveOrShot("observe", requireValue(args.browserId, "browserId"), signal, args.includeScreenshot);
          case "screenshot":
            return await executeObserveOrShot("screenshot", requireValue(args.browserId, "browserId"), signal);
          case "wait":
            return await executeWait(requireValue(args.browserId, "browserId"), args, signal);
          case "open": {
            const url = requireValue(args.url, "url");
            if (args.groupId !== undefined && args.groupId !== null) {
              groups.getGroup(conversationId, scopeProjectId, args.groupId);
            }
            return approved(`open ${url}`, "The user rejected opening that URL in the local browser.", async () => {
              const tab = await deps.controller.open({ ...(args.browser === undefined ? {} : { browser: args.browser }), url }, signal, wait);
              const group = groups.resolveOrCreateForOpen({
                browserId: tab.browserId,
                conversationId,
                ...(args.groupColor === undefined ? {} : { groupColor: args.groupColor }),
                ...(args.groupId === undefined || args.groupId === null ? {} : { groupId: args.groupId }),
                ...(args.groupTitle === undefined ? {} : { groupTitle: args.groupTitle }),
                projectId: scopeProjectId,
              });
              return okResult({
                ...tab,
                ...(group === null ? {} : { group, tabGroupScope: "logical" }),
              });
            });
          }
          case "navigate": {
            const browserId = requireValue(args.browserId, "browserId");
            const url = requireValue(args.url, "url");
            return approved(`navigate ${url}`, "The user rejected navigating the local browser.", async () =>
              okResult({ browserId, surface: "external_cdp", ...(await deps.controller.navigate(browserId, url, signal, wait)) }));
          }
          case "back":
          case "forward": {
            const browserId = requireValue(args.browserId, "browserId");
            const dir = args.action;
            return approved(`${dir} ${browserId}`, "The user rejected local browser history navigation.", async () =>
              okResult({ browserId, surface: "external_cdp", ...(await deps.controller.historyStep(browserId, dir, signal)) }));
          }
          case "reload": {
            const browserId = requireValue(args.browserId, "browserId");
            return approved(`reload ${browserId}`, "The user rejected reloading the local browser.", async () => {
              await deps.controller.reload(browserId, signal);
              return okResult({ browserId, reloaded: true, surface: "external_cdp" });
            });
          }
          case "stop": {
            const browserId = requireValue(args.browserId, "browserId");
            return approved(`stop ${browserId}`, "The user rejected stopping the local browser load.", async () => {
              await deps.controller.stopLoading(browserId, signal);
              return okResult({ browserId, stopped: true, surface: "external_cdp" });
            });
          }
          case "click": {
            const browserId = requireValue(args.browserId, "browserId");
            const target = args.elementId ?? `${requireValue(args.x, "x")},${requireValue(args.y, "y")}`;
            return approved(`click ${args.button} ${args.clickCount} ${target}`, "The user rejected clicking in the local browser.", async () => {
              await deps.controller.click(browserId, {
                button: args.button,
                clickCount: args.clickCount,
                ...(args.elementId === undefined ? { x: args.x, y: args.y } : { elementId: args.elementId }),
              }, signal);
              return okResult({ browserId, clicked: true, surface: "external_cdp" });
            });
          }
          case "move": {
            const browserId = requireValue(args.browserId, "browserId");
            const target = args.elementId ?? `${requireValue(args.x, "x")},${requireValue(args.y, "y")}`;
            return approved(`move ${target}`, "The user rejected moving the local browser pointer.", async () => {
              await deps.controller.move(browserId, {
                ...(args.elementId === undefined ? { x: args.x, y: args.y } : { elementId: args.elementId }),
              }, signal);
              return okResult({ browserId, moved: true, surface: "external_cdp" });
            });
          }
          case "mouse_down":
          case "mouse_up": {
            const browserId = requireValue(args.browserId, "browserId");
            const x = requireValue(args.x, "x");
            const y = requireValue(args.y, "y");
            const kind = args.action === "mouse_down" ? "mouseDown" : "mouseUp";
            return approved(`${kind} ${args.button} ${x},${y}`, "The user rejected pointer button input in the local browser.", async () => {
              await deps.controller.mouseButton(browserId, kind, args.button, x, y, signal);
              return okResult({ browserId, [kind]: true, surface: "external_cdp" });
            });
          }
          case "drag": {
            const browserId = requireValue(args.browserId, "browserId");
            const dragPath = requireValue(args.path, "path");
            return approved(`drag ${args.button}`, "The user rejected dragging in the local browser.", async () => {
              await deps.controller.drag(browserId, args.button, dragPath, args.smooth, signal);
              return okResult({ browserId, dragged: true, surface: "external_cdp" });
            });
          }
          case "fill": {
            const browserId = requireValue(args.browserId, "browserId");
            const elementId = requireValue(args.elementId, "elementId");
            const text = browserFillText(args);
            return approved(`fill ${elementId}`, "The user rejected filling the local browser field.", async () => {
              await deps.controller.fill(browserId, elementId, text, signal);
              return okResult({ browserId, elementId, filled: true, surface: "external_cdp" });
            });
          }
          case "select": {
            const browserId = requireValue(args.browserId, "browserId");
            const elementId = requireValue(args.elementId, "elementId");
            const value = requireValue(args.value, "value");
            return approved(`select ${elementId}`, "The user rejected selecting that option in the local browser.", async () => {
              await deps.controller.select(browserId, elementId, value, signal);
              return okResult({ browserId, elementId, selected: value, surface: "external_cdp" });
            });
          }
          case "type": {
            const browserId = requireValue(args.browserId, "browserId");
            const text = requireValue(args.text, "text");
            return approved("type focused-element", "The user rejected typing into the local browser.", async () => {
              await deps.controller.typeText(browserId, text, signal);
              return okResult({ browserId, typed: true, surface: "external_cdp" });
            });
          }
          case "key": {
            const browserId = requireValue(args.browserId, "browserId");
            const key = requireValue(args.key, "key");
            return approved(`key ${[...args.modifiers, key].join("+")}`, "The user rejected pressing keys in the local browser.", async () => {
              await deps.controller.pressKey(browserId, key, args.modifiers, signal);
              return okResult({ browserId, key, surface: "external_cdp" });
            });
          }
          case "scroll": {
            const browserId = requireValue(args.browserId, "browserId");
            const deltaY = requireValue(args.deltaY, "deltaY");
            return approved(`scroll ${args.deltaX},${deltaY}`, "The user rejected scrolling the local browser.", async () => {
              await deps.controller.scroll(browserId, { deltaX: args.deltaX, deltaY, x: args.x, y: args.y }, signal);
              return okResult({ browserId, scrolled: true, surface: "external_cdp" });
            });
          }
          case "close": {
            const browserId = requireValue(args.browserId, "browserId");
            return approved(`close ${browserId}`, "The user rejected closing the local browser tab.", async () => {
              await deps.controller.closeTab(browserId, signal);
              groups.removeTab(browserId, { pruneIfEmpty: true });
              return okResult({ browserId, closed: true, surface: "external_cdp" });
            });
          }
          case "close_tabs": {
            if (args.browserIds !== undefined && args.exceptBrowserIds !== undefined) {
              throw new Error("Use browserIds or exceptBrowserIds, not both.");
            }
            const listed = await deps.controller.listTabs(signal, args.browser);
            const selectedIds = args.browserIds
              ?? listed.tabs
                .map((tab) => tab.browserId)
                .filter((id) => !(args.exceptBrowserIds ?? []).includes(id));
            return approved(`close_tabs ${selectedIds.join(" ")}`, "The user rejected closing local browser tabs.", async () => {
              const closedBrowserIds: string[] = [];
              for (const id of [...new Set(selectedIds)]) {
                await deps.controller.closeTab(id, signal);
                groups.removeTab(id, { pruneIfEmpty: true });
                closedBrowserIds.push(id);
              }
              return okResult({ closedBrowserIds, surface: "external_cdp" });
            });
          }
          case "create_group": {
            if (args.browserIds !== undefined && args.browserIds.length > 0) {
              await requireLiveExternalTabs(args.browserIds, signal, args.browser);
            }
            const group = groups.createGroup({
              ...(args.browserIds === undefined ? {} : { tabIds: args.browserIds }),
              ...(args.collapsed === undefined ? {} : { collapsed: args.collapsed }),
              ...(args.groupColor === undefined ? {} : { color: args.groupColor }),
              conversationId,
              projectId: scopeProjectId,
              ...(args.groupTitle === undefined ? {} : { title: args.groupTitle }),
            });
            return okResult({ group, surface: "external_cdp", tabGroupScope: "logical" });
          }
          case "update_group": {
            const groupId = externalGroupIdSchema.parse(args.groupId);
            if (args.groupTitle === undefined && args.groupColor === undefined && args.collapsed === undefined) {
              throw new Error("Provide at least one field to update: groupTitle, groupColor, or collapsed.");
            }
            const group = groups.updateGroup({
              ...(args.collapsed === undefined ? {} : { collapsed: args.collapsed }),
              ...(args.groupColor === undefined ? {} : { color: args.groupColor }),
              conversationId,
              groupId,
              projectId: scopeProjectId,
              ...(args.groupTitle === undefined ? {} : { title: args.groupTitle }),
            });
            return okResult({ group, surface: "external_cdp", tabGroupScope: "logical" });
          }
          case "group_tabs": {
            const tabIds = requireValue(args.browserIds, "browserIds");
            await requireLiveExternalTabs(tabIds, signal, args.browser);
            const group = groups.assignTabs({
              conversationId,
              groupId: args.groupId ?? null,
              projectId: scopeProjectId,
              tabIds,
            });
            return okResult(
              group === null
                ? { browserIds: tabIds, surface: "external_cdp", tabGroupScope: "logical", ungrouped: true }
                : { group, surface: "external_cdp", tabGroupScope: "logical" },
            );
          }
          case "close_group": {
            const groupId = externalGroupIdSchema.parse(args.groupId);
            const existing = groups.getGroup(conversationId, scopeProjectId, groupId);
            if (args.keepTabs === true) {
              groups.removeGroup(conversationId, scopeProjectId, groupId);
              return okResult({
                closedBrowserIds: [],
                closedGroup: true,
                groupId,
                keepTabs: true,
                keptBrowserIds: existing.tabIds,
                surface: "external_cdp",
                tabGroupScope: "logical",
              });
            }
            return approved(`close_group ${groupId}`, "The user rejected closing the local browser tab group.", async () => {
              const tabIds = groups.getTabIdsInGroup(conversationId, scopeProjectId, groupId);
              const closedBrowserIds: string[] = [];
              for (const id of tabIds) {
                try {
                  await deps.controller.closeTab(id, signal);
                  closedBrowserIds.push(id);
                } catch (error) {
                  if (!(error instanceof ExternalBrowserError && error.code === "EXTERNAL_BROWSER_TAB_NOT_FOUND")) {
                    throw error;
                  }
                }
              }
              groups.removeGroup(conversationId, scopeProjectId, groupId);
              return okResult({
                closedBrowserIds,
                closedGroup: true,
                groupId,
                keepTabs: false,
                surface: "external_cdp",
                tabGroupScope: "logical",
              });
            });
          }
        }
      } catch (error) {
        return formatControllerError(error);
      }
    },
    onRunFinished: () => {
      const config = deps.getConfig();
      if (config.keepOpenOnFinish) return;
      // Closing the user's existing Chrome socket prompts again on the next run.
      if (deps.isAvailable() && config.connectionMode === "cdp_endpoint") {
        const status = deps.controller.getStatus();
        if (!status.connected || status.connectionKind === "current_chrome") return;
      }
      deps.controller.disconnect();
    },
  };
}
