import {
  parseToolArguments,
  ToolArgumentsError,
} from "@agent/core";
import { browserTabGroupColorSchema } from "@agent/protocol";
import { z } from "zod";

import { sampleSmoothCurve } from "../annotations/annotation-svg-renderer.js";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";
import type { ManagedBrowserInteraction } from "../windows/managed-browser-controller.js";

export const browserIdSchema = z.string().uuid();
export const browserGroupTitleSchema = z.string().trim().max(80);

export const BROWSER_TOOL_NAMES = {
  control: "browser_control",
  // Legacy names remain executable for compatibility callers. New model
  // requests receive only browser_control from getDefinitions().
  click: "browser_click",
  close: "browser_close",
  fill: "browser_fill",
  key: "browser_key",
  navigate: "browser_navigate",
  observe: "browser_observe",
  open: "browser_open",
  scroll: "browser_scroll",
  select: "browser_select_option",
  wait: "browser_wait",
} as const;

export const browserOpenArgumentsSchema = z.object({
  background: z.boolean().default(false),
  groupColor: browserTabGroupColorSchema.optional(),
  groupId: browserIdSchema.optional(),
  groupTitle: browserGroupTitleSchema.optional(),
  width: z.number().int().min(320).max(2560).optional(),
  height: z.number().int().min(240).max(2160).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  url: z.string().trim().min(1).max(8_192),
}).strict();

export const browserCreateGroupArgumentsSchema = z.object({
  browserIds: z.array(browserIdSchema).max(100).optional(),
  collapsed: z.boolean().optional(),
  color: browserTabGroupColorSchema.optional(),
  title: browserGroupTitleSchema.optional(),
}).strict();

export const browserUpdateGroupArgumentsSchema = z.object({
  collapsed: z.boolean().optional(),
  color: browserTabGroupColorSchema.optional(),
  groupId: browserIdSchema,
  title: browserGroupTitleSchema.optional(),
}).strict().refine(
  (value) => value.title !== undefined || value.color !== undefined || value.collapsed !== undefined,
  { message: "Provide at least one field to update: groupTitle, groupColor, or collapsed." },
);

export const browserGroupTabsArgumentsSchema = z.object({
  browserIds: z.array(browserIdSchema).min(1).max(100),
  groupId: browserIdSchema.nullable().default(null),
}).strict();

export const browserGroupReferenceArgumentsSchema = z.object({
  groupId: browserIdSchema,
  keepTabs: z.boolean().default(false),
}).strict();

export const browserReferenceArgumentsSchema = z.object({ browserId: browserIdSchema }).strict();

export const browserNavigateArgumentsSchema = browserReferenceArgumentsSchema.extend({
  url: z.string().trim().min(1).max(8_192),
}).strict();

export const browserElementArgumentsSchema = browserReferenceArgumentsSchema.extend({
  elementId: z.string().trim().min(1).max(120),
}).strict();

const browserPointFields = {
  x: z.number().int().min(0).max(50_000),
  y: z.number().int().min(0).max(50_000),
} as const;

const browserClickArgumentsSchema = browserReferenceArgumentsSchema.extend({
  button: z.enum(["left", "middle", "right"]).default("left"),
  clickCount: z.union([z.literal(1), z.literal(2)]).default(1),
  elementId: z.string().trim().min(1).max(120).optional(),
  x: browserPointFields.x.optional(),
  y: browserPointFields.y.optional(),
}).strict().superRefine((value, context) => {
  const hasElement = value.elementId !== undefined;
  const hasPoint = value.x !== undefined || value.y !== undefined;
  if (hasElement === hasPoint || (hasPoint && (value.x === undefined || value.y === undefined))) {
    context.addIssue({
      code: "custom",
      message: "Provide exactly one click target: elementId, or both x and y.",
    });
  }
});

const browserMoveArgumentsSchema = browserReferenceArgumentsSchema.extend({
  elementId: z.string().trim().min(1).max(120).optional(),
  x: browserPointFields.x.optional(),
  y: browserPointFields.y.optional(),
}).strict().superRefine((value, context) => {
  const hasElement = value.elementId !== undefined;
  const hasPoint = value.x !== undefined || value.y !== undefined;
  if (hasElement === hasPoint || (hasPoint && (value.x === undefined || value.y === undefined))) {
    context.addIssue({ code: "custom", message: "Provide exactly one move target: elementId, or both x and y." });
  }
});

const browserMouseButtonArgumentsSchema = browserReferenceArgumentsSchema.extend({
  button: z.enum(["left", "middle", "right"]).default("left"),
  ...browserPointFields,
}).strict();

const browserDragArgumentsSchema = browserReferenceArgumentsSchema.extend({
  button: z.enum(["left", "middle", "right"]).default("left"),
  path: z.array(z.object(browserPointFields).strict()).min(2).max(100),
  smooth: z.boolean().optional(),
}).strict();

const browserFillArgumentsSchema = browserElementArgumentsSchema.extend({
  text: z.string().max(32_000),
}).strict();

const browserSelectArgumentsSchema = browserElementArgumentsSchema.extend({
  value: z.string().max(4_000),
}).strict();

const browserKeyArgumentsSchema = browserReferenceArgumentsSchema.extend({
  key: z.string().trim().min(1).max(64),
  modifiers: z.array(z.enum(["alt", "control", "meta", "shift"])).max(4).default([]),
}).strict();

const browserTypeArgumentsSchema = browserReferenceArgumentsSchema.extend({
  text: z.string().min(1).max(32_000),
}).strict();

const browserScrollArgumentsSchema = browserReferenceArgumentsSchema.extend({
  deltaX: z.number().int().min(-20_000).max(20_000).default(0),
  deltaY: z.number().int().min(-20_000).max(20_000),
  x: browserPointFields.x.optional(),
  y: browserPointFields.y.optional(),
}).strict();

export const browserWaitArgumentsSchema = browserReferenceArgumentsSchema.extend({
  text: z.string().trim().min(1).max(1_000).optional(),
  timeoutMs: z.number().int().min(100).max(30_000).default(1_000),
  urlIncludes: z.string().trim().min(1).max(2_000).optional(),
}).strict();

/** Some models use the select action's value field for text inputs. Never infer a clear from an omitted field. */
export function browserFillText(args: { text?: string | undefined; value?: string | undefined }): string {
  const text = args.text ?? args.value;
  if (text !== undefined && (args.value === undefined || args.value === text)) return text;
  const message = text === undefined
    ? "fill requires text (or value). To clear the field, pass an explicit empty string."
    : "Conflicting fill arguments. Provide a single replacement string in text.";
  throw new ToolArgumentsError(message, [{ code: "invalid_fill", path: ["text"], message }]);
}

export const browserControlArgumentsSchema = z.object({
  action: z.enum([
    "open",
    "list",
    "show",
    "observe",
    "screenshot",
    "navigate",
    "back",
    "forward",
    "reload",
    "stop",
    "click",
    "move",
    "mouse_down",
    "mouse_up",
    "drag",
    "fill",
    "type",
    "select",
    "key",
    "scroll",
    "wait",
    "close",
    "close_tabs",
    "create_group",
    "update_group",
    "group_tabs",
    "close_group",
  ]).describe("Browser action to perform."),
  browserId: browserIdSchema.optional()
    .describe("Browser ID from action=open/list. Refresh stale IDs with list. Background tabs are released when their Run ends. Required except for open, list, close_tabs, create_group, update_group, group_tabs and close_group."),
  browserIds: z.array(browserIdSchema).max(100).optional()
    .describe("For close_tabs, create_group, or group_tabs. For close_tabs, omit both ID lists to close all current-conversation tabs."),
  exceptBrowserIds: z.array(browserIdSchema).max(100).optional()
    .describe("For close_tabs, keep these IDs and close the other current-conversation tabs. Do not combine with browserIds."),
  groupId: browserIdSchema.nullable().optional()
    .describe("Tab group ID for open, update_group, group_tabs, or close_group (null/omitted ungroups in group_tabs)."),
  groupTitle: browserGroupTitleSchema.optional()
    .describe("Tab group title for open (auto-joins matching title or creates a group), create_group, or update_group."),
  groupColor: browserTabGroupColorSchema.optional()
    .describe("Tab group color (grey, blue, red, yellow, green, pink, purple, cyan, orange) for open, create_group, or update_group."),
  collapsed: z.boolean().optional()
    .describe("Collapsed state for create_group or update_group."),
  keepTabs: z.boolean().optional()
    .describe("For close_group, true disbands the group while keeping its open tabs (defaults to false)."),
  background: z.boolean().optional()
    .describe("For open, true registers a sidebar tab silently without selecting it or opening the sidebar. Users can inspect the same live page. Defaults to false."),
  width: z.number().int().min(320).max(2560).optional()
    .describe("CSS viewport width for background open, defaults to 1280."),
  height: z.number().int().min(240).max(2160).optional()
    .describe("CSS viewport height for background open, defaults to 800."),
  deltaX: z.number().int().min(-20_000).max(20_000).optional()
    .describe("Horizontal pixel delta for action=scroll; defaults to 0."),
  deltaY: z.number().int().min(-20_000).max(20_000).optional()
    .describe("Vertical pixel delta required for action=scroll."),
  button: z.enum(["left", "middle", "right"]).optional()
    .describe("Mouse button for click, mouse_down, mouse_up or drag; defaults to left."),
  clickCount: z.union([z.literal(1), z.literal(2)]).optional()
    .describe("Use 2 for a double-click; defaults to 1."),
  elementId: z.string().trim().min(1).max(120).optional()
    .describe("Fresh element reference returned by observe. Use for click/move when available; required for fill/select."),
  includeScreenshot: z.boolean().optional()
    .describe("For observe, false returns DOM controls and page text only, ideal for forms and verifying settings. Default true."),
  key: z.string().trim().min(1).max(64).optional()
    .describe("Electron accelerator key code for action=key, for example Enter, Tab, A or F5."),
  modifiers: z.array(z.enum(["alt", "control", "meta", "shift"])).max(4).optional()
    .describe("Optional modifier keys for action=key."),
  name: z.string().trim().min(1).max(120).optional()
    .describe("Optional visible tab name for action=open."),
  text: z.string().max(32_000).optional()
    .describe("Replacement text for fill, keyboard text for type, or visible text condition for wait."),
  timeoutMs: z.number().int().min(100).max(30_000).optional()
    .describe("Wait duration for action=wait; defaults to 1000."),
  url: z.string().trim().min(1).max(8_192).optional()
    .describe("HTTP/HTTPS URL or search text required for open and navigate."),
  value: z.string().max(4_000).optional()
    .describe("Option value or unique label for select. For fill prefer text, or provide value alone as an alias."),
  x: browserPointFields.x.optional()
    .describe("Screenshot pixel X coordinate for pointer actions, or optional scroll anchor."),
  y: browserPointFields.y.optional()
    .describe("Screenshot pixel Y coordinate for pointer actions, or optional scroll anchor."),
  path: z.array(z.object(browserPointFields).strict()).min(2).max(100).optional()
    .describe("Ordered screenshot-coordinate path required for action=drag."),
  smooth: z.boolean().optional()
    .describe("Optional smooth curve interpolation (Catmull-Rom spline) for action=drag."),
  urlIncludes: z.string().trim().min(1).max(2_000).optional()
    .describe("Optional URL substring condition for action=wait."),
}).strict();

/** Browser reads can refresh element references, so a tab never shares a window with itself. */
export function getBrowserToolExecutionPolicy(toolName: string, rawArguments: string): ToolExecutionPolicy {
  if (toolName === BROWSER_TOOL_NAMES.control) {
    try {
      const { action, browserId } = parseToolArguments(rawArguments);
      if (action === "observe" || action === "screenshot") {
        const tab = browserIdSchema.safeParse(browserId);
        if (tab.success) return { kind: "parallel", group: "read", resourceKey: "browser:" + tab.data.toLowerCase() };
      }
    } catch {
      // Keep malformed calls on the normal handler validation path.
    }
  }
  return { kind: "serial" };
}

export function browserInteractionFor(
  kind: ManagedBrowserInteraction["kind"],
  rawArguments: unknown,
): ManagedBrowserInteraction & { browserId: string } {
  switch (kind) {
    case "click": {
      const value = browserClickArgumentsSchema.parse(rawArguments);
      if (value.elementId === undefined && (value.x === undefined || value.y === undefined)) {
        throw new Error("A coordinate click requires both x and y.");
      }
      return {
        browserId: value.browserId,
        button: value.button,
        clickCount: value.clickCount,
        ...(value.elementId === undefined ? { x: value.x!, y: value.y! } : { elementId: value.elementId }),
        kind,
      };
    }
    case "move": {
      const value = browserMoveArgumentsSchema.parse(rawArguments);
      if (value.elementId === undefined && (value.x === undefined || value.y === undefined)) {
        throw new Error("A coordinate move requires both x and y.");
      }
      return {
        browserId: value.browserId,
        ...(value.elementId === undefined ? { x: value.x!, y: value.y! } : { elementId: value.elementId }),
        kind,
      };
    }
    case "mouseDown":
    case "mouseUp": {
      const value = browserMouseButtonArgumentsSchema.parse(rawArguments);
      return { browserId: value.browserId, button: value.button, kind, x: value.x, y: value.y };
    }
    case "drag": {
      const value = browserDragArgumentsSchema.parse(rawArguments);
      const path = value.smooth === true
        ? sampleSmoothCurve(value.path, 100).map((point) => ({
          x: Math.min(50_000, Math.max(0, Math.round(point.x))),
          y: Math.min(50_000, Math.max(0, Math.round(point.y))),
        }))
        : value.path;
      return { browserId: value.browserId, button: value.button, kind, path };
    }
    case "fill": {
      const value = browserFillArgumentsSchema.parse(rawArguments);
      return { browserId: value.browserId, elementId: value.elementId, kind, text: value.text };
    }
    case "select": {
      const value = browserSelectArgumentsSchema.parse(rawArguments);
      return { browserId: value.browserId, elementId: value.elementId, kind, value: value.value };
    }
    case "key": {
      const value = browserKeyArgumentsSchema.parse(rawArguments);
      return { browserId: value.browserId, key: value.key, kind, modifiers: value.modifiers };
    }
    case "type": {
      const value = browserTypeArgumentsSchema.parse(rawArguments);
      return { browserId: value.browserId, kind, text: value.text };
    }
    case "scroll": {
      const value = browserScrollArgumentsSchema.parse(rawArguments);
      return {
        browserId: value.browserId,
        deltaX: value.deltaX,
        deltaY: value.deltaY,
        kind,
        ...(value.x === undefined || value.y === undefined ? {} : { x: value.x, y: value.y }),
      };
    }
  }
}

export function browserWaitMatches(
  observation: { text: string; url: string },
  condition: { text?: string | undefined; urlIncludes?: string | undefined },
): boolean {
  return (condition.text === undefined || observation.text.includes(condition.text))
    && (condition.urlIncludes === undefined || observation.url.includes(condition.urlIncludes));
}

export function browserInteractionPermissionPattern(action: ManagedBrowserInteraction): string {
  switch (action.kind) {
    case "click":
      return action.elementId === undefined
        ? `click ${action.button} ${action.clickCount} ${action.x},${action.y}`
        : `click ${action.button} ${action.clickCount} ${action.elementId}`;
    case "move":
      return action.elementId === undefined ? `move ${action.x},${action.y}` : `move ${action.elementId}`;
    case "mouseDown":
    case "mouseUp":
      return `${action.kind} ${action.button} ${action.x},${action.y}`;
    case "drag":
      return `drag ${action.button} ${action.path.map((point) => `${point.x},${point.y}`).join(" ")}`;
    case "fill":
    case "select":
      return `${action.kind} ${action.elementId}`;
    case "type":
      return "type focused-element";
    case "key":
      return `key ${[...action.modifiers, action.key].join("+")}`;
    case "scroll":
      return `scroll ${action.deltaX},${action.deltaY} ${action.x ?? "center"},${action.y ?? "center"}`;
  }
}
