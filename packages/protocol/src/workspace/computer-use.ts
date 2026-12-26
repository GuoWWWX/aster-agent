import { z } from "zod";
import {
  annotationCoordinateModeSchema,
  annotationIdSchema,
  annotationListSchema,
  screenAnnotationSummarySchema,
} from "../conversation/annotations.js";

export const computerApplicationSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  executablePath: z.string().min(1).max(4096)
    .refine((value) => /^[a-z]:\\/iu.test(value) && /\.exe$/iu.test(value) && !/[\r\n\0]/u.test(value), "请选择本机的 .exe 文件。"),
  enabled: z.boolean(),
}).strict();
export const computerUsePlatformSchema = z.enum(["win32", "darwin", "linux", "unsupported"]);
export type ComputerUsePlatform = z.infer<typeof computerUsePlatformSchema>;

export const computerUseWorkspaceModeSchema = z.enum(["shared", "virtual_display", "background"]);
export type ComputerUseWorkspaceMode = z.infer<typeof computerUseWorkspaceModeSchema>;

export const computerUseVirtualDisplayResolutionSchema = z.enum(["1920x1080", "1600x900", "1280x720"]);
export type ComputerUseVirtualDisplayResolution = z.infer<typeof computerUseVirtualDisplayResolutionSchema>;

export const computerUseVirtualDisplayStatusSchema = z.object({
  active: z.boolean(),
  driverInstalled: z.boolean(),
  secondaryMonitorAvailable: z.boolean(),
  source: z.enum(["virtual_driver", "secondary_monitor"]).nullable(),
  displayIndex: z.number().int().nonnegative().nullable(),
  displayId: z.string().min(1).nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  relocatedWindowCount: z.number().int().nonnegative(),
  previewOpen: z.boolean(),
  frameStats: z.object({ mode: z.enum(["stream", "thumbnail"]), frames: z.number().int().nonnegative(), samples: z.number().int().nonnegative().optional() }).optional(),
  backendId: z.string().min(1).max(64).nullable().optional(),
  backendLabel: z.string().min(1).max(120).nullable().optional(),
  installActionLabel: z.string().min(1).max(80).nullable().optional(),
  setupSummary: z.string().min(1).max(300).nullable().optional(),
  canInstallDriver: z.boolean().optional(),
}).strict();
export type ComputerUseVirtualDisplayStatus = z.infer<typeof computerUseVirtualDisplayStatusSchema>;

export const computerUseDriverInstallResultSchema = z.object({
  launched: z.boolean(),
  method: z.enum(["package_manager", "system_settings", "release_page", "bundled", "unsupported"]),
  message: z.string().min(1).max(400),
}).strict();
export type ComputerUseDriverInstallResult = z.infer<typeof computerUseDriverInstallResultSchema>;

export const computerUseConfigurationSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  administrator: z.boolean(),
  accessMode: z.enum(["ask", "all"]).default("ask"),
  applications: z.array(computerApplicationSchema).max(100),
  blockedApplications: z.array(computerApplicationSchema).max(100).default([]),
  workspaceMode: computerUseWorkspaceModeSchema.default("shared"),
  virtualDisplayResolution: computerUseVirtualDisplayResolutionSchema.default("1920x1080"),
  autoReturnWindowsOnStop: z.boolean().default(true),
  showAiCursor: z.boolean().default(true),
  liveWindowVision: z.boolean().default(false),
  liveWindowFps: z.union([z.literal(1), z.literal(2), z.literal(4)]).default(2),
}).strict().superRefine((value, context) => {
  for (const list of ["applications", "blockedApplications"] as const) {
    const ids = new Set<string>();
    const paths = new Set<string>();
    for (const application of value[list]) {
      const canonical = application.executablePath.toLowerCase();
      if (ids.has(application.id) || paths.has(canonical)) {
        context.addIssue({ code: "custom", path: [list], message: "软件不可重复添加。" });
      }
      ids.add(application.id); paths.add(canonical);
    }
  }
});
export type ComputerUseConfiguration = z.infer<typeof computerUseConfigurationSchema>;
export type ComputerApplication = z.infer<typeof computerApplicationSchema>;
/** Preserve host-approved grants while applying explicit edits from a settings snapshot. */
export function mergeComputerApplicationGrants(baseline: ComputerApplication[], requested: ComputerApplication[], latest: ComputerApplication[]): ComputerApplication[] {
  const original = new Map(baseline.map((application) => [application.id, application]));
  const server = new Map(latest.map((application) => [application.id, application]));
  const merged = requested.flatMap((application) => {
    if (original.has(application.id) && JSON.stringify(original.get(application.id)) === JSON.stringify(application)) {
      const saved = server.get(application.id); return saved === undefined ? [] : [saved];
    }
    return [application];
  });
  for (const application of latest) {
    if (!original.has(application.id) && !merged.some((value) => value.id === application.id || value.executablePath.toLowerCase() === application.executablePath.toLowerCase())) merged.push(application);
  }
  return merged;
}
export const saveComputerUseConfigurationArgumentsSchema = z.tuple([z.union([
  computerUseConfigurationSchema,
  z.object({ configuration: computerUseConfigurationSchema, baselineApplications: z.array(computerApplicationSchema).max(100) }).strict(),
])]).transform(([value]) => "configuration" in value ? [value.configuration, value.baselineApplications] as const : [value, undefined] as const);
export const DEFAULT_COMPUTER_USE_CONFIGURATION: ComputerUseConfiguration = {
  version: 1,
  enabled: false,
  administrator: false,
  accessMode: "ask",
  applications: [],
  blockedApplications: [],
  workspaceMode: "shared",
  virtualDisplayResolution: "1920x1080",
  autoReturnWindowsOnStop: true,
  showAiCursor: true,
  liveWindowVision: false,
  liveWindowFps: 2,
};
export const computerApplicationIconDataUrlSchema = z.string().max(300_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u);
export const computerApplicationIconsSchema = z.record(z.uuid(), computerApplicationIconDataUrlSchema.nullable());
export type ComputerApplicationIcons = z.infer<typeof computerApplicationIconsSchema>;
export const computerAccessDecisionSchema = z.enum(["deny", "session", "permanent"]);
export type ComputerAccessDecision = z.infer<typeof computerAccessDecisionSchema>;
export const computerAccessRequestStatusSchema = z.enum(["pending", "resolved", "cancelled"]);
export type ComputerAccessRequestStatus = z.infer<typeof computerAccessRequestStatusSchema>;
export const computerAccessRequestSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  displayConversationId: z.uuid(),
  sourceTitle: z.string().max(200),
  runId: z.uuid().nullable(),
  application: computerApplicationSchema,
  iconDataUrl: computerApplicationIconDataUrlSchema.nullable(),
  status: computerAccessRequestStatusSchema,
  decision: computerAccessDecisionSchema.nullable(),
  createdAt: z.iso.datetime(),
}).strict();
export type ComputerAccessRequest = z.infer<typeof computerAccessRequestSchema>;
export const listComputerAccessRequestsInputSchema = z.object({ conversationId: z.uuid() }).strict();
export type ListComputerAccessRequestsInput = z.infer<typeof listComputerAccessRequestsInputSchema>;
export const listComputerAccessRequestsIpcArgumentsSchema = z.tuple([listComputerAccessRequestsInputSchema]);
export const respondComputerAccessRequestInputSchema = z.object({
  requestId: z.uuid(),
  decision: computerAccessDecisionSchema,
}).strict();
export type RespondComputerAccessRequestInput = z.infer<typeof respondComputerAccessRequestInputSchema>;
export const respondComputerAccessRequestIpcArgumentsSchema = z.tuple([respondComputerAccessRequestInputSchema]);
export const computerUseCursorStyleSchema = z.enum([
  "cobalt_classic",
  "emerald_chevron",
  "violet_spark",
  "amber_beacon",
  "rose_target",
  "cyan_orbit",
]);
export type ComputerUseCursorStyle = z.infer<typeof computerUseCursorStyleSchema>;

export const computerUseActiveCursorSchema = z.object({
  cursorId: z.string().min(1).max(80),
  ownerId: z.string().min(1).max(80),
  label: z.string().min(1).max(64),
  style: computerUseCursorStyleSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/u),
  windowId: z.string().nullable().optional(),
}).strict();
export type ComputerUseActiveCursor = z.infer<typeof computerUseActiveCursorSchema>;

export const displayFrameRequestSchema = z.object({
  lastFrameKey: z.number().int().positive().optional(),
  full: z.boolean(),
  conversationIds: z.array(z.string().min(1).max(128)).max(32),
}).strict();
export type DisplayFrameRequest = z.infer<typeof displayFrameRequestSchema>;

export const displayFrameSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
  image: z.string().startsWith("data:image/jpeg;base64,").nullable(),
  frameKey: z.number().int().positive().optional(),
  jpeg: z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength > 2 && bytes.byteLength <= 8_000_000
    && bytes[0] === 0xff && bytes[1] === 0xd8).optional(),
  unavailable: z.boolean().optional(),
  thumbnail: z.boolean().optional(),
  conversationIds: z.array(z.string()),
  cursors: z.array(z.object({
    conversationId: z.string().optional(),
    color: computerUseActiveCursorSchema.shape.color,
    label: computerUseActiveCursorSchema.shape.label,
    x: z.number().min(0).max(1).optional(),
    y: z.number().min(0).max(1).optional(),
  }).strict()),
}).strict().nullable();
export type DisplayFrame = z.infer<typeof displayFrameSchema>;

export const computerUseStatusSchema = z.object({
  workspaceMode: computerUseWorkspaceModeSchema.optional(),
  supported: z.boolean(),
  running: z.boolean(),
  elevated: z.boolean(),
  platform: computerUsePlatformSchema.optional(),
  annotations: z.object({
    visible: z.boolean(),
    count: z.number().int().nonnegative(),
    displayIndex: z.number().int().nonnegative().nullable(),
    items: z.array(screenAnnotationSummarySchema).optional(),
  }).strict().optional(),
  virtualDisplay: computerUseVirtualDisplayStatusSchema.optional(),
  activeCursors: z.array(computerUseActiveCursorSchema).optional(),
}).strict();
export type ComputerUseStatus = z.infer<typeof computerUseStatusSchema>;
const windowIdSchema = z.string().regex(/^\d{1,20}$/u);
const cursorIdSchema = z.string().trim().min(1).max(40)
  .refine((value) => !/[\r\n\0]/u.test(value), "光标标识包含非法字符。");
const elementRefSchema = z.string().regex(/^e[1-9]\d{0,5}$/u);
const elementOperationSchema = z.enum(["invoke", "set_value", "toggle", "select", "focus", "scroll"]);
const coordinateSchema = z.number().int().min(0).max(32768);
const signedCoordinateSchema = z.number().int().min(-32768).max(32768);
const pointSchema = z.object({ x: coordinateSchema, y: coordinateSchema }).strict();
const signedPointSchema = z.object({ x: signedCoordinateSchema, y: signedCoordinateSchema }).strict();
const buttonSchema = z.enum(["left", "right", "middle"]);
const keySchema = z.enum([
  "Enter", "Tab", "Escape", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown",
  "Left", "Right", "Up", "Down", "Space", "CapsLock", "NumLock", "ScrollLock", "PrintScreen", "Pause",
  "Semicolon", "Equal", "Comma", "Minus", "Period", "Slash", "Backquote", "BracketLeft", "Backslash", "BracketRight", "Quote",
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
]);
const modifiersSchema = z.array(z.enum(["control", "shift", "alt", "win"])).max(4)
  .refine((values) => new Set(values).size === values.length, "修饰键不能重复。").default([]);
/** A bounded input operation; no held input state can escape an operation or sequence. */
export const computerInputStepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("focus") }).strict(),
  z.object({ action: z.literal("move"), ...pointSchema.shape }).strict(),
  z.object({ action: z.literal("click"), ...pointSchema.shape, button: buttonSchema.default("left"), count: z.number().int().min(1).max(3).default(1) }).strict(),
  z.object({ action: z.literal("drag"), path: z.array(signedPointSchema).min(2).max(256),
    button: buttonSchema.default("left"), durationMs: z.number().int().min(100).max(5000).default(500), smooth: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("type"), text: z.string().min(1).max(4000) }).strict(),
  z.object({ action: z.literal("paste"), text: z.string().min(1).max(4000) }).strict(),
  z.object({ action: z.literal("key"), key: keySchema, modifiers: modifiersSchema }).strict(),
  z.object({ action: z.literal("scroll"), x: coordinateSchema.optional(), y: coordinateSchema.optional(),
    axis: z.enum(["vertical", "horizontal"]).default("vertical"), delta: z.number().int().min(-10).max(10).refine((value) => value !== 0) }).strict(),
  z.object({ action: z.literal("wait"), durationMs: z.number().int().min(50).max(5000) }).strict(),
  z.object({
    action: z.literal("act_element"),
    elementId: elementRefSchema,
    operation: elementOperationSchema.default("invoke"),
    value: z.string().max(4000).optional(),
    axis: z.enum(["vertical", "horizontal"]).default("vertical"),
    delta: z.number().int().min(-10).max(10).refine((value) => value !== 0).optional(),
    fallbackToClick: z.boolean().default(true),
  }).strict(),
]);
const inputActions = computerInputStepSchema.options.map((schema) =>
  schema.extend({
    windowId: windowIdSchema,
    cursorId: cursorIdSchema.optional(),
    screenshotAfter: z.boolean().optional(),
  }),
);
export const computerUseArgumentsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }).strict(),
  z.object({ action: z.literal("start") }).strict(),
  z.object({ action: z.literal("stop") }).strict(),
  z.object({ action: z.literal("list"), query: z.string().trim().min(1).max(120).optional() }).strict(),
  z.object({ action: z.literal("launch"), applicationId: z.uuid() }).strict(),
  z.object({
    action: z.literal("open_application"),
    applicationName: z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]*$/u),
    desktop: z.literal("virtual").optional(),
  }).strict(),
  z.object({ action: z.literal("displays") }).strict(),
  z.object({
    action: z.literal("capture_screen"),
    displayIndex: z.number().int().min(0).max(15).optional(),
    includeAnnotations: z.boolean().default(false),
  }).strict(),
  z.object({
    action: z.literal("annotate_screen"),
    displayIndex: z.number().int().min(0).max(15).default(0),
    mode: z.enum(["replace", "append", "update"]).default("replace"),
    coordinateMode: annotationCoordinateModeSchema.optional(),
    annotations: annotationListSchema.optional(),
    removeIds: z.array(annotationIdSchema).min(1).max(100).optional(),
    showHint: z.boolean().default(true),
    cursorId: cursorIdSchema.optional(),
    animate: z.boolean().optional(),
  }).strict(),
  z.object({ action: z.literal("clear_annotations") }).strict(),
  z.object({
    action: z.literal("observe"),
    windowId: windowIdSchema,
    cursorId: cursorIdSchema.optional(),
    interactiveOnly: z.boolean().optional(),
    query: z.string().trim().min(1).max(120).optional(),
    maxElements: z.number().int().min(1).max(300).optional(),
  }).strict(),
  z.object({ action: z.literal("screenshot"), windowId: windowIdSchema, cursorId: cursorIdSchema.optional() }).strict(),
  ...inputActions,
  z.object({
    action: z.literal("sequence"),
    windowId: windowIdSchema,
    cursorId: cursorIdSchema.optional(),
    screenshotAfter: z.boolean().optional(),
    steps: z.array(computerInputStepSchema).min(1).max(30),
  }).strict(),
]).superRefine((command, context) => {
  if (command.action === "annotate_screen") {
    if (command.mode === "update") {
      if ((command.annotations?.length ?? 0) === 0 && (command.removeIds?.length ?? 0) === 0) {
        context.addIssue({
          code: "custom",
          message: "mode: \"update\" 时至少需要提供 removeIds 或 annotations。",
        });
      }
    } else {
      if ((command.annotations?.length ?? 0) === 0) {
        context.addIssue({
          code: "custom",
          message: "replace / append 模式必须提供至少一条 annotations。",
        });
      }
      if (command.removeIds !== undefined) {
        context.addIssue({
          code: "custom",
          message: "只有 mode: \"update\" 支持 removeIds。",
        });
      }
    }
    if (command.annotations) {
      const seenIds = new Set<string>();
      for (const item of command.annotations) {
        if (item.id === undefined) continue;
        if (seenIds.has(item.id)) {
          context.addIssue({
            code: "custom",
            message: `annotations 列表中的 id "${item.id}" 重复。`,
          });
          break;
        }
        seenIds.add(item.id);
      }
    }
  }
  const steps = command.action === "sequence" ? command.steps : [command];
  let duration = 0, characters = 0;
  for (let stepIndex = 0; stepIndex < steps.length; stepIndex++) {
    const step = steps[stepIndex]!;
    if (step.action === "scroll" && ((step.x === undefined) !== (step.y === undefined))) {
      context.addIssue({ code: "custom", message: "滚动位置必须同时提供 x 和 y，或都省略以使用鼠标当前位置。" });
    }
    if (step.action === "act_element") {
      if (step.operation === "set_value" && step.value === undefined) {
        context.addIssue({ code: "custom", message: "set_value 操作必须提供 value。" });
      }
      if (step.operation === "scroll" && step.delta === undefined) {
        context.addIssue({ code: "custom", message: "scroll 操作必须提供非零 delta。" });
      }
      if (step.value !== undefined) {
        characters += step.value.length;
      }
    }
    if (step.action === "drag") {
      const startPoint = step.path[0];
      if (startPoint !== undefined && (startPoint.x < 0 || startPoint.y < 0)) {
        context.addIssue({
          code: "custom",
          path: command.action === "sequence" ? ["steps", stepIndex, "path", 0] : ["path", 0],
          message: "拖拽起点 path[0] 必须位于目标窗口内（x >= 0 且 y >= 0）。",
        });
      }
      duration += step.durationMs;
    }
    if (step.action === "wait") duration += step.durationMs;
    if (step.action === "type" || step.action === "paste") characters += step.text.length;
  }
  if (duration > 10_000 || characters > 8000) context.addIssue({ code: "custom", message: "动作序列最多拖动与等待共 10 秒、输入 8000 字符，请拆分执行。" });
});
export type ComputerUseArguments = z.infer<typeof computerUseArgumentsSchema>;
