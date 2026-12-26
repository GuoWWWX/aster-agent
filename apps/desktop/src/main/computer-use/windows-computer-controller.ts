import { isDeepStrictEqual } from "node:util";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { computerApplicationSchema, computerUseArgumentsSchema, type ComputerApplication, type AgentErrorCode, type ComputerUseArguments, type ComputerUseConfiguration, type ComputerUseDriverInstallResult, type ComputerUseStatus } from "@agent/protocol";
import type { AnnotationCursorKeyframe } from "../annotations/annotation-drawing-plan.js";
import { sampleSmoothCurve } from "../annotations/annotation-svg-renderer.js";
import type { ScreenDisplayInfo, ScreenPresentationPort } from "../windows/screen-annotation-overlay.js";
import { applicationName, discoverLaunchEntries } from "./windows-application-discovery.js";
import { selectApplicationToOpen } from "./open-application.js";
import { DisplayFrames } from "./display-frames.js";
import type { DisplayFrameRequest } from "@agent/protocol";
import type { VirtualDisplayPreviewPort } from "../windows/virtual-display-preview.js";
import type { ComputerApplicationPermissions, ComputerUseExecutionContext } from "./computer-application-permissions.js";
import type {
  ComputerControlPort,
  ComputerResponse,
  DesktopComputerControlPort,
  VirtualDisplayDriverProvider,
} from "./computer-control-port.js";
import { ComputerCursorRegistry, type CursorDescriptor } from "./computer-cursor-registry.js";
import { createWindowsParsecVddProvider } from "./virtual-display-driver.js";
import { disablePhysicalFallback, requiresForegroundInput } from "./background-input.js";
import driverSource from "./windows-driver.ps1";
import { LiveWindowFrames } from "./live-window-frames.js";
import virtualDisplaySource from "./windows-virtual-display.cs";

export type { ComputerControlPort, ComputerResponse };
const responseSchema = z.discriminatedUnion("ok", [
  z.object({ id: z.uuid(), ok: z.literal(true), value: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ id: z.uuid(), ok: z.literal(false), code: z.string().max(100), completedSteps: z.number().int().min(0).max(30).optional(), failedStep: z.number().int().min(1).max(30).optional() }).strict(),
]);
const driverEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("annotations_cleared"), reason: z.literal("escape") }).strict(),
  z.object({
    event: z.literal("ai_cursor"),
    cursorId: z.string().min(1).max(80).optional(),
    style: z.string().min(1).max(40).optional(),
    ownerTag: z.string().max(64).nullable().optional(),
    screenX: z.number().int(),
    screenY: z.number().int(),
    label: z.string().max(120).nullable().optional(),
    pulse: z.boolean(),
    visible: z.boolean(),
  }).strict(),
]);
const virtualDisplayBoundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();
const virtualDisplayConfigureResultSchema = z.object({
  showAiCursor: z.boolean().optional(),
  virtualDisplay: z.object({
    active: z.boolean(),
    source: z.enum(["virtual_driver", "secondary_monitor"]),
    deviceName: z.string().nullable().optional(),
    driverIndex: z.number().int(),
    bounds: virtualDisplayBoundsSchema,
    workArea: virtualDisplayBoundsSchema,
    relocatedWindowCount: z.number().int().nonnegative(),
  }).nullable().optional(),
}).strict();
type ActiveVirtualDisplaySession = {
  source: "virtual_driver" | "secondary_monitor";
  driverIndex: number;
  displayIndex: number | null;
  displayId: string | null;
  physicalBounds: { x: number; y: number; width: number; height: number };
  relocatedWindowCount: number;
};
const readySchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/u), elevated: z.boolean() }).strict();
const psQuote = (value: string): string => `'${value.replaceAll("'", "''")}'`;
const windowBoundsSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();
const windowStateSchema = z.enum(["normal", "minimized", "maximized"]);
const windowMetadataSchema = z.object({
  windowId: z.string().regex(/^\d{1,20}$/u),
  title: z.string().max(512),
  executablePath: computerApplicationSchema.shape.executablePath,
  bounds: windowBoundsSchema.optional(),
  state: windowStateSchema.optional(),
  isForeground: z.boolean().optional(),
}).strict();
function controlError(code: AgentErrorCode, message: string): Error {
  return Object.assign(new Error(message), { code, id: randomUUID(), retryable: false });
}

function resampleDragPath(
  pathPoints: readonly { x: number; y: number }[],
  smooth?: boolean,
): Array<{ x: number; y: number }> {
  if (smooth !== true) return pathPoints.map((pt) => ({ x: pt.x, y: pt.y }));
  const sampled = sampleSmoothCurve(pathPoints, 256);
  const clampCoord = (value: number, min: number): number =>
    Math.min(32_768, Math.max(min, Math.round(value)));
  const rounded: Array<{ x: number; y: number }> = [];
  for (let index = 0; index < sampled.length; index++) {
    const pt = sampled[index]!;
    const minCoord = index === 0 ? 0 : -32_768;
    const x = clampCoord(pt.x, minCoord);
    const y = clampCoord(pt.y, minCoord);
    const prev = rounded.at(-1);
    if (prev === undefined || prev.x !== x || prev.y !== y) {
      rounded.push({ x, y });
    }
  }
  if (rounded.length < 2 && pathPoints.length >= 2) {
    rounded.push({
      x: clampCoord(pathPoints.at(-1)!.x, -32_768),
      y: clampCoord(pathPoints.at(-1)!.y, -32_768),
    });
  }
  return rounded.slice(0, 256);
}

function omitCursorId(value: Record<string, unknown>): Record<string, unknown> {
  if (!("cursorId" in value)) return value;
  const clone: Record<string, unknown> = { ...value };
  delete clone.cursorId;
  return clone;
}

function prepareDriverCommand(command: ComputerUseArguments): Record<string, unknown> {
  if (command.action === "drag") {
    const { smooth, path: dragPath, ...rest } = command;
    return omitCursorId({ ...rest, path: resampleDragPath(dragPath, smooth) });
  }
  if (command.action === "sequence") {
    const { steps, ...rest } = command;
    return omitCursorId({
      ...rest,
      steps: steps.map((step) => {
        if (step.action !== "drag") return step;
        const { smooth, path: dragPath, ...stepRest } = step;
        return { ...stepRest, path: resampleDragPath(dragPath, smooth) };
      }),
    });
  }
  return omitCursorId(command);
}

type PendingResponse = {
  id: string;
  ownerSignal: AbortSignal | null;
  readOnly: boolean;
  detach: () => void;
  resolve: (value: ComputerResponse) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
};

type ActiveRunEntry = {
  signal: AbortSignal;
  ownerId: string;
  target?: string;
  approval: AbortController;
  conversationId?: string;
  onAbort: () => void;
};

/** Multi-cursor, per-window concurrent desktop controller with serialized foreground input. */
export class WindowsComputerController implements DesktopComputerControlPort {
  public readonly supported = process.platform === "win32";

  private socket: Socket | null = null;
  private server: Server | null = null;
  private process: ChildProcess | null = null;
  private elevated = false;
  private starting: Promise<ComputerUseStatus> | null = null;
  private lifecycleQueue: Promise<unknown> = Promise.resolve();
  private readonly windowQueues = new Map<string, Promise<unknown>>();
  private rejectPending: ((error: Error) => void) | null = null;
  private readonly pendingResponses = new Map<string, PendingResponse>();
  private generation = 0;
  private sessionAbort = new AbortController();
  private readonly catalog = new Map<string, ComputerApplication>();
  private readonly backgroundApps = new Set<string>();
  private readonly participants = new WeakMap<AbortSignal, number>();
  private readonly stoppedRuns = new WeakSet<AbortSignal>();
  private readonly activeRuns = new Map<AbortSignal, ActiveRunEntry>();
  private annotationOwner: AbortSignal | null = null;
  private annotationAnimationAbort: AbortController | null = null;
  private virtualDisplaySession: ActiveVirtualDisplaySession | null = null;
  private readonly cursors: ComputerCursorRegistry;
  private readonly displayFrames: DisplayFrames;

  private get keepDisplayConnected(): boolean {
    return this.virtualDisplaySession !== null && this.configuration.getConfiguration().workspaceMode === "virtual_display";
  }
  private readonly liveFrames = new LiveWindowFrames();
  public constructor(
    private readonly configuration: { getConfiguration(): ComputerUseConfiguration },
    private readonly permissions: Pick<ComputerApplicationPermissions, "describe" | "state" | "authorize" | "grants" | "clearSession"> | null = null,
    private readonly presentation: ScreenPresentationPort | null = null,
    private readonly preview: VirtualDisplayPreviewPort | null = null,
    private readonly driverProvider: VirtualDisplayDriverProvider = createWindowsParsecVddProvider(),
    resolveConversationTitle: ((conversationId: string) => string | null) | null = null,
  ) {
    this.cursors = new ComputerCursorRegistry(resolveConversationTitle);
    this.displayFrames = new DisplayFrames(
      () => this.socket && !this.socket.destroyed ? this.virtualDisplaySession : null,
      () => this.activeRuns.values(),
      () => this.configuration.getConfiguration().showAiCursor ? this.cursors.listActiveCursors() : [],
      preview,
    );
  }
  public getDisplayFrame(input: DisplayFrameRequest) { return this.displayFrames.read(input); }
  public getStatus(): ComputerUseStatus {
    const displays = this.presentation?.listDisplays() ?? [];
    const running = this.socket !== null && !this.socket.destroyed;
    const driverInstalled = this.driverProvider.isReady();
    return {
      workspaceMode: this.configuration.getConfiguration().workspaceMode,
      supported: this.supported,
      running,
      elevated: this.elevated,
      platform: this.driverProvider.platform,
      ...(this.presentation === null ? {} : { annotations: this.presentation.getAnnotationState() }),
      virtualDisplay: {
        active: running && this.virtualDisplaySession !== null,
        driverInstalled,
        secondaryMonitorAvailable: displays.some((display) => !display.primary),
        source: running ? (this.virtualDisplaySession?.source ?? null) : null,
        displayIndex: running ? (this.virtualDisplaySession?.displayIndex ?? null) : null,
        displayId: running ? (this.virtualDisplaySession?.displayId ?? null) : null,
        width: running ? (this.virtualDisplaySession?.physicalBounds.width ?? null) : null,
        height: running ? (this.virtualDisplaySession?.physicalBounds.height ?? null) : null,
        relocatedWindowCount: running ? (this.virtualDisplaySession?.relocatedWindowCount ?? 0) : 0,
        previewOpen: this.preview?.isOpen() ?? false,
        frameStats: this.preview?.frameStats?.(),
        backendId: this.driverProvider.backendId,
        backendLabel: this.driverProvider.backendLabel,
        installActionLabel: this.driverProvider.installActionLabel,
        setupSummary: driverInstalled ? this.driverProvider.readySummary : this.driverProvider.missingGuidance,
        canInstallDriver: this.driverProvider.installActionLabel !== null,
      },
      activeCursors: running ? this.cursors.listActiveCursors() : [],
    };
  }
  public start(): Promise<ComputerUseStatus> {
    if (this.starting !== null) return this.starting;
    if (this.getStatus().running) return Promise.resolve(this.getStatus());
    this.starting = this.launch().finally(() => { this.starting = null; });
    return this.starting;
  }
  public stop(): void {
    this.liveFrames.stop();
    this.displayFrames.clear();
    this.generation++;
    this.virtualDisplaySession = null;
    this.annotationOwner = null;
    this.cancelAnnotationAnimation();
    this.cursors.clear();
    try { this.preview?.hide(); } catch { /* Ignore preview teardown errors during stop. */ }
    try { this.presentation?.clearAnnotations(); } catch { /* Ignore overlay teardown errors during stop. */ }
    for (const entry of this.activeRuns.values()) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
    this.activeRuns.clear();
    this.windowQueues.clear();
    for (const pending of this.pendingResponses.values()) {
      pending.cleanup();
      pending.reject(controlError("PROCESS_CANCELLED", "电脑控制已停止。"));
    }
    this.pendingResponses.clear();
    const reject = this.rejectPending; this.rejectPending = null;
    reject?.(controlError("PROCESS_CANCELLED", "电脑控制已停止。"));
    this.sessionAbort.abort(); this.sessionAbort = new AbortController();
    this.permissions?.clearSession(); this.catalog.clear(); this.backgroundApps.clear();
    const connected = this.socket !== null;
    this.socket?.destroy(); this.socket = null;
    this.server?.close(); this.server = null;
    const child = this.process; this.process = null;
    // EOF reaches the native reader concurrently with input, so it can release held buttons and restore relocated windows before exiting.
    if (connected && child !== null) setTimeout(() => child.kill(), 1500).unref(); else child?.kill();
    this.elevated = false;
  }
  public async applyConfiguration(previous: ComputerUseConfiguration, saved: ComputerUseConfiguration): Promise<void> {
    // Display preferences must not re-run Activate(), which would unplug the current monitor.
    if (!this.keepDisplayConnected || previous.workspaceMode !== "virtual_display" || !saved.enabled
      || previous.administrator !== saved.administrator || previous.accessMode !== saved.accessMode
      || !isDeepStrictEqual(previous.applications, saved.applications)
      || !isDeepStrictEqual(previous.blockedApplications, saved.blockedApplications)) {
      this.stop();
      return;
    }
    if (!saved.liveWindowVision || saved.liveWindowFps !== previous.liveWindowFps) this.liveFrames.stop();
    if (previous.showAiCursor === saved.showAiCursor && previous.autoReturnWindowsOnStop === saved.autoReturnWindowsOnStop) return;
    const result = await this.request({ action: "update_display_options", showAiCursor: saved.showAiCursor,
      autoReturnWindowsOnStop: saved.autoReturnWindowsOnStop }, saved, this.sessionAbort.signal);
    if (!result.ok) throw controlError("CONFLICT", "副屏选项已保存，重新连接后生效。");
  }
  // Keep the legacy IPC response shape without opening a window over the user's desktop.
  public openPreview(): Promise<ComputerUseStatus> {
    return Promise.resolve(this.getStatus());
  }
  public readStatus(): Promise<ComputerUseStatus> {
    // Reuse the visible panel's status query. Never poll or queue behind an active native action.
    if (!this.virtualDisplaySession?.relocatedWindowCount || this.pendingResponses.size) return Promise.resolve(this.getStatus());
    return this.displayWindowStatus("display_window_count");
  }
  public returnWindows(): Promise<ComputerUseStatus> {
    return this.displayWindowStatus("return_windows");
  }
  private async displayWindowStatus(action: "display_window_count" | "return_windows"): Promise<ComputerUseStatus> {
    const session = this.virtualDisplaySession;
    if (this.socket && !this.socket.destroyed && session) {
      const response = await this.request(
        { action },
        this.configuration.getConfiguration(),
        this.sessionAbort.signal,
      );
      if (response.ok && session === this.virtualDisplaySession && typeof response.value.relocatedWindowCount === "number") {
        session.relocatedWindowCount = response.value.relocatedWindowCount;
        this.syncPreviewState();
      }
    }
    return this.getStatus();
  }
  public installVirtualDisplayDriver(): Promise<ComputerUseDriverInstallResult> {
    this.driverProvider.invalidateCache();
    return this.driverProvider.install();
  }
  /** Release ownership for this Run; tears down only this Run's cursor when other Runs continue. */
  public peekLiveFrame(signal: AbortSignal) { return this.liveFrames.take(signal, false); }
  public takeLiveFrame(signal: AbortSignal) { return this.liveFrames.take(signal); }
  public windowParticipant(signal: AbortSignal) {
    const entry = this.activeRuns.get(signal);
    return entry && { target: entry.target, conversationId: entry.conversationId };
  }
  public async stopWindowRun(signal: AbortSignal): Promise<void> {
    this.stoppedRuns.add(signal);
    this.activeRuns.get(signal)?.approval.abort();
    this.liveFrames.stop(signal);
    if (this.annotationOwner === signal) this.cancelAnnotationAnimation();
    for (const pending of this.pendingResponses.values()) {
      if (pending.ownerSignal !== signal) continue;
      pending.detach();
      pending.resolve({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    }
    await this.detachRun(signal, true);
  }
  public releaseRun(signal: AbortSignal): void {
    this.liveFrames.stop(signal);
    void this.detachRun(signal, this.keepDisplayConnected);
  }
  public execute(input: ComputerUseArguments, signal: AbortSignal, context?: ComputerUseExecutionContext): Promise<ComputerResponse> {
    const requested = computerUseArgumentsSchema.parse(input);
    const generation = this.generation;
    const queueKey = this.resolveExecutionQueueKey(requested);
    const runTask = async (): Promise<ComputerResponse> => {
      signal.throwIfAborted();
      if (generation !== this.generation) throw controlError("PROCESS_CANCELLED", "电脑控制已停止；旧操作不会在重新启动后执行。");
      const configuration = this.configuration.getConfiguration();
      if (!configuration.enabled) return { ok: false as const, code: "COMPUTER_USE_DISABLED" };
      const opening = requested.action === "open_application" ? requested : null;
      if (opening?.desktop === "virtual" && configuration.workspaceMode !== "virtual_display") {
        return { ok: false, code: "VIRTUAL_DISPLAY_REQUIRED" };
      }
      if (requested.action === "status") return { ok: true as const, value: { ...await this.readStatus() } };
      this.liveFrames.stop(signal);
      const previous = this.participants.get(signal);
      if (this.stoppedRuns.has(signal) || (previous !== undefined && previous !== this.generation)) {
        return { ok: false as const, code: "COMPUTER_CONTROL_STOPPED" };
      }
      if (requested.action === "stop") {
        if (this.activeRuns.size > 0 && !this.activeRuns.has(signal)) {
          return { ok: false as const, code: "COMPUTER_CONTROL_BUSY" };
        }
        this.stoppedRuns.add(signal);
        this.participants.set(signal, this.generation);
        // The user owns the connected display. A tool can release only its own run.
        if (this.keepDisplayConnected || (this.activeRuns.size > 1 && this.activeRuns.has(signal))) {
          await this.detachRun(signal, true);
          return { ok: true as const, value: { ...this.getStatus() } };
        }
        this.stop();
        return { ok: true as const, value: { ...this.getStatus() } };
      }
      if (requested.action === "start") {
        if (this.getStatus().running && configuration.administrator !== this.elevated) return { ok: false as const, code: "COMPUTER_PERMISSION_CHANGED" };
        const ownerId = this.claimRun(signal, context);
        const { cursor, evicted } = this.cursors.ensurePrimaryCursor(ownerId, context?.conversationId);
        const wasRunning = this.getStatus().running;
        await this.start();
        signal.throwIfAborted();
        if (evicted.length > 0) {
          void this.request({ action: "remove_cursors", cursorIds: evicted }, configuration, this.sessionAbort.signal).catch(() => undefined);
        }
        if (configuration.showAiCursor && (wasRunning || cursor.cursorId !== "default")) {
          await this.request({ action: "upsert_cursor", label: "就绪" }, configuration, signal, undefined, cursor);
        }
        return { ok: true as const, value: { ...this.getStatus() } };
      }
      if (opening && !this.getStatus().running) {
        await this.start();
        signal.throwIfAborted();
        if (generation !== this.generation) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
      }
      if (opening && configuration.workspaceMode === "virtual_display" && !this.virtualDisplaySession) {
        return { ok: false, code: "VIRTUAL_DISPLAY_SETUP_FAILED" };
      }
      let resolved: Exclude<ComputerUseArguments, { action: "open_application" }>;
      if (requested.action === "open_application") {
        this.claimRun(signal, context);
        const match = await this.resolveApplicationToOpen(requested.applicationName, configuration, signal);
        if (!match.ok) return match;
        if (generation !== this.generation) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
        resolved = match.command;
      } else {
        resolved = requested;
      }
      const command = resolved;
      if (configuration.administrator && !this.getStatus().running) return { ok: false as const, code: "ADMINISTRATOR_START_REQUIRED" };
      if (!this.getStatus().running) return { ok: false as const, code: "COMPUTER_START_REQUIRED" };
      if (configuration.administrator !== this.elevated) return { ok: false as const, code: "COMPUTER_PERMISSION_CHANGED" };
      if (configuration.workspaceMode === "background") {
        if (requiresForegroundInput(command)) return { ok: false, code: "BACKGROUND_INPUT_REQUIRED" };
        disablePhysicalFallback(command);
      }
      if (command.action === "displays" || command.action === "capture_screen" || command.action === "annotate_screen" || command.action === "clear_annotations") {
        if (this.presentation === null) return { ok: false as const, code: "PRESENTATION_UNAVAILABLE" };
        switch (command.action) {
          case "displays":
            this.claimRun(signal, context);
            return {
              ok: true as const,
              value: {
                displays: this.presentation.listDisplays().map((display) => ({
                  ...display,
                  ...(this.virtualDisplaySession?.displayIndex === display.displayIndex
                    ? { isAiVirtualDisplay: true }
                    : {}),
                })),
                annotations: this.presentation.getAnnotationState(),
              },
            };
          case "capture_screen": {
            this.claimRun(signal, context);
            const capture = await this.presentation.captureScreen({
              displayIndex: command.displayIndex ?? this.virtualDisplaySession?.displayIndex ?? 0,
              includeAnnotations: command.includeAnnotations,
            }, signal);
            signal.throwIfAborted();
            if (this.stoppedRuns.has(signal)) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
            if (generation !== this.generation || !this.getStatus().running) {
              throw controlError("PROCESS_CANCELLED", "电脑控制已停止。");
            }
            return {
              ok: true as const,
              value: {
                ...capture,
                includeAnnotations: command.includeAnnotations,
              },
            };
          }
          case "annotate_screen": {
            if (this.annotationOwner !== null && this.annotationOwner !== signal && this.activeRuns.has(this.annotationOwner)) {
              return { ok: false as const, code: "COMPUTER_CONTROL_BUSY" };
            }
            this.cancelAnnotationAnimation();
            const ownerId = this.claimRun(signal, context);
            this.annotationOwner = signal;
            const resolvedCursor = this.cursors.resolveForCommand(ownerId, {
              ...(context?.conversationId === undefined ? {} : { conversationId: context.conversationId }),
              ...(command.cursorId === undefined ? {} : { explicitCursorId: command.cursorId }),
            });
            if (resolvedCursor.evicted.length > 0) {
              void this.request(
                { action: "remove_cursors", cursorIds: resolvedCursor.evicted },
                configuration,
                this.sessionAbort.signal,
              ).catch(() => undefined);
            }
            const annotated = await this.presentation.annotateScreen({
              displayIndex: command.displayIndex,
              mode: command.mode,
              ...(command.coordinateMode === undefined ? {} : { coordinateMode: command.coordinateMode }),
              ...(command.annotations === undefined ? {} : { annotations: command.annotations }),
              ...(command.removeIds === undefined ? {} : { removeIds: command.removeIds }),
              showHint: false,
              animate: command.animate ?? true,
            });
            if (signal.aborted || generation !== this.generation || !this.getStatus().running) {
              this.presentation.clearAnnotations();
              this.annotationOwner = null;
              signal.throwIfAborted();
              throw controlError("PROCESS_CANCELLED", "电脑控制已停止。");
            }
            const liveState = this.presentation.getAnnotationState();
            if (liveState.count === 0) {
              this.annotationOwner = null;
            }
            let synced: ComputerResponse;
            try {
              synced = await this.request(
                { action: "set_annotations", count: liveState.count },
                this.configuration.getConfiguration(),
                signal,
              );
            } catch (error) {
              this.presentation.clearAnnotations();
              this.annotationOwner = null;
              throw error;
            }
            if (!synced.ok) {
              this.presentation.clearAnnotations();
              this.annotationOwner = null;
              return synced;
            }
            const trace = annotated.cursorTrace;
            if (trace !== undefined && trace.keyframes.length > 0) {
              const animAbort = new AbortController();
              this.annotationAnimationAbort = animAbort;
              try {
                if (this.configuration.getConfiguration().showAiCursor) {
                  await this.request(
                    { action: "animate_cursor_path", keyframes: trace.keyframes },
                    this.configuration.getConfiguration(),
                    signal,
                    undefined,
                    resolvedCursor.cursor,
                  ).catch(() => undefined);
                }
                if (signal.aborted || generation !== this.generation || !this.getStatus().running) {
                  this.presentation.clearAnnotations();
                  this.annotationOwner = null;
                  signal.throwIfAborted();
                  throw controlError("PROCESS_CANCELLED", "电脑控制已停止。");
                }
                if (!animAbort.signal.aborted) {
                  this.presentation.startAnnotationAnimation?.();
                  await this.waitForAnnotationAnimation(trace.totalDurationMs, signal, animAbort.signal);
                }
              } finally {
                if (this.annotationAnimationAbort === animAbort) {
                  this.annotationAnimationAbort = null;
                }
              }
              if (signal.aborted || generation !== this.generation || !this.getStatus().running) {
                this.presentation.clearAnnotations();
                this.annotationOwner = null;
                signal.throwIfAborted();
                throw controlError("PROCESS_CANCELLED", "电脑控制已停止。");
              }
            }
            const finalState = this.presentation.getAnnotationState();
            if (finalState.count === 0) {
              this.annotationOwner = null;
            }
            const resolvedItems = annotated.items ?? finalState.items;
            return {
              ok: true as const,
              value: {
                visible: finalState.visible,
                count: finalState.count,
                displayIndex: annotated.displayIndex,
                width: annotated.width,
                height: annotated.height,
                nextStepNumber: annotated.nextStepNumber,
                assignedStepNumbers: annotated.assignedStepNumbers,
                ...(resolvedItems === undefined ? {} : { items: resolvedItems }),
                ...(annotated.addedIds === undefined ? {} : { addedIds: annotated.addedIds }),
                ...(annotated.updatedIds === undefined ? {} : { updatedIds: annotated.updatedIds }),
                ...(annotated.removedIds === undefined ? {} : { removedIds: annotated.removedIds }),
              },
            };
          }
          case "clear_annotations": {
            if (this.annotationOwner !== null && this.annotationOwner !== signal && this.activeRuns.has(this.annotationOwner)) {
              return { ok: false as const, code: "COMPUTER_CONTROL_BUSY" };
            }
            this.cancelAnnotationAnimation();
            this.claimRun(signal, context);
            const cleared = this.presentation.clearAnnotations();
            this.annotationOwner = null;
            const synced = await this.request(
              { action: "set_annotations", count: 0 },
              this.configuration.getConfiguration(),
              signal,
            );
            if (!synced.ok) return synced;
            return {
              ok: true as const,
              value: cleared,
            };
          }
        }
      }
      const ownerId = this.claimRun(signal, context);
      if (command.action === "list") return this.list(configuration, signal, command.query);
      let application: ComputerApplication | undefined;
      let expectedExecutablePath: string | undefined;
      let resolvedCursor: CursorDescriptor | undefined;
      if (command.action === "launch") application = configuration.applications.find((value) => value.id === command.applicationId) ?? this.catalog.get(command.applicationId);
      else {
        const resolved = this.cursors.resolveForCommand(ownerId, {
          ...(context?.conversationId === undefined ? {} : { conversationId: context.conversationId }),
          windowId: command.windowId,
          ...("cursorId" in command && command.cursorId !== undefined ? { explicitCursorId: command.cursorId } : {}),
        });
        resolvedCursor = resolved.cursor;
        if (resolved.evicted.length > 0) {
          void this.request({ action: "remove_cursors", cursorIds: resolved.evicted }, configuration, this.sessionAbort.signal).catch(() => undefined);
        }
        const identity = await this.request({ action: "identify", windowId: command.windowId }, configuration, signal);
        if (!identity.ok) return identity;
        const executablePath = z.object({ executablePath: computerApplicationSchema.shape.executablePath }).strict().parse(identity.value).executablePath;
        expectedExecutablePath = executablePath;
        application = this.describe(executablePath);
      }
      if (application === undefined) return { ok: false as const, code: "APPLICATION_NOT_ALLOWED" };
      const participant = this.activeRuns.get(signal);
      if (participant) participant.target = application.name;
      const access = this.access(application, this.configuration.getConfiguration());
      if (access === "blocked") return { ok: false as const, code: "APPLICATION_BLOCKED" };
      if (access !== "allowed") {
        if (!participant) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
        const approval = AbortSignal.any([signal, this.sessionAbort.signal, participant.approval.signal]);
        const allowed = await this.permissions?.authorize(application, approval, context).catch((error: unknown) => {
          if (participant.approval.signal.aborted) return false;
          throw error;
        });
        if (this.stoppedRuns.has(signal)) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
        if (!allowed) return { ok: false, code: "APPLICATION_ACCESS_DENIED" };
      }
      signal.throwIfAborted();
      if (generation !== this.generation) throw controlError("PROCESS_CANCELLED", "电脑控制已停止。");
      if (command.action === "launch" && configuration.workspaceMode === "background" && !this.virtualDisplaySession) {
        const error = await this.configureVirtualDisplaySession(configuration, application.executablePath);
        signal.throwIfAborted();
        if (generation !== this.generation) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
        if (error) return { ok: false, code: error };
        if (this.access(application, this.configuration.getConfiguration()) !== "allowed") {
          return { ok: false, code: "APPLICATION_ACCESS_DENIED" };
        }
      }
      if (this.stoppedRuns.has(signal)) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
      const currentConfig = this.configuration.getConfiguration();
      if (!currentConfig.enabled || this.access(application, currentConfig) !== "allowed") {
        return { ok: false, code: "APPLICATION_ACCESS_DENIED" };
      }
      if (opening && currentConfig.workspaceMode !== configuration.workspaceMode) {
        return { ok: false, code: "COMPUTER_PERMISSION_CHANGED" };
      }
      this.catalog.set(application.id, { ...application, enabled: true });
      const response = await this.request(
        prepareDriverCommand(command), currentConfig, signal, expectedExecutablePath, resolvedCursor, opening !== null,
      );
      if (this.stoppedRuns.has(signal)) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
      if (response.ok && configuration.liveWindowVision && "windowId" in command && command.action !== "screenshot"
        && !("screenshotAfter" in command && command.screenshotAfter !== undefined) && expectedExecutablePath) {
        const target = application;
        const windowId = command.windowId;
        const permitted = (): boolean => {
          const current = this.configuration.getConfiguration();
          return generation === this.generation && this.activeRuns.has(signal) && current.enabled && current.liveWindowVision
            && this.access(target, current) === "allowed";
        };
        this.liveFrames.watch({ signal, windowId, fps: configuration.liveWindowFps, permitted,
          read: previousFrame => this.request({ action: "sample_window", windowId, previousFrame }, this.configuration.getConfiguration(),
            signal, expectedExecutablePath, resolvedCursor) });
      }
      if (response.ok && this.virtualDisplaySession !== null && typeof response.value.relocatedWindowCount === "number") {
        this.virtualDisplaySession.relocatedWindowCount = response.value.relocatedWindowCount;
        this.syncPreviewState();
      }
      return response;
    };
    if (requested.action === "status") {
      return runTask();
    }
    return this.enqueueOn(queueKey, runTask);
  }
  private resolveExecutionQueueKey(command: ComputerUseArguments): string {
    if (
      command.action === "start"
      || command.action === "stop"
      || command.action === "launch"
      || command.action === "open_application"
      || command.action === "list"
      || command.action === "annotate_screen"
      || command.action === "clear_annotations"
    ) {
      return "lifecycle";
    }
    if ("windowId" in command) {
      return `win:${command.windowId}`;
    }
    return "shared_read";
  }
  private enqueueOn(queueKey: string, task: () => Promise<ComputerResponse>): Promise<ComputerResponse> {
    if (queueKey === "lifecycle") {
      const next = this.lifecycleQueue.catch(() => undefined).then(task);
      this.lifecycleQueue = next.catch(() => undefined);
      return next;
    }
    if (queueKey === "shared_read") {
      return this.lifecycleQueue.catch(() => undefined).then(task);
    }
    const prev = this.windowQueues.get(queueKey) ?? Promise.resolve();
    const next = Promise.all([prev.catch(() => undefined), this.lifecycleQueue.catch(() => undefined)]).then(task);
    const tail = next.catch(() => undefined);
    this.windowQueues.set(queueKey, tail);
    void tail.finally(() => {
      if (this.windowQueues.get(queueKey) === tail) {
        this.windowQueues.delete(queueKey);
      }
    });
    return next;
  }
  private claimRun(signal: AbortSignal, context?: ComputerUseExecutionContext): string {
    if (this.stoppedRuns.has(signal)) throw controlError("PROCESS_CANCELLED", "本轮窗口控制已停止。");
    const existing = this.activeRuns.get(signal);
    if (existing !== undefined) return existing.ownerId;
    const ownerId = this.cursors.resolveOwnerId(signal, context?.conversationId);
    const onAbort = (): void => this.handleRunAborted(signal);
    const entry: ActiveRunEntry = {
      signal,
      approval: new AbortController(),
      ownerId,
      ...(context?.conversationId === undefined ? {} : { conversationId: context.conversationId }),
      onAbort,
    };
    this.activeRuns.set(signal, entry);
    this.participants.set(signal, this.generation);
    signal.addEventListener("abort", onAbort, { once: true });
    return ownerId;
  }
  private handleRunAborted(signal: AbortSignal): void {
    if (!this.activeRuns.has(signal)) return;
    // A native sequence already dispatched to the driver can only be interrupted by closing the socket.
    const inFlight = [...this.pendingResponses.values()].some(pending => pending.ownerSignal === signal && !pending.readOnly);
    if (this.activeRuns.size <= 1 && (!this.keepDisplayConnected || inFlight)) {
      this.stop();
      return;
    }
    void this.detachRun(signal, true);
    for (const pending of this.pendingResponses.values()) {
      if (pending.ownerSignal === signal) {
        pending.detach();
        pending.reject(controlError("PROCESS_CANCELLED", "电脑操作已取消；不会自动重放。"));
      }
    }
  }
  private detachRun(signal: AbortSignal, removeCursors: boolean): Promise<void> {
    const entry = this.activeRuns.get(signal);
    if (entry === undefined) return Promise.resolve();
    this.activeRuns.delete(signal);
    signal.removeEventListener("abort", entry.onAbort);
    if (this.annotationOwner === signal) {
      this.annotationOwner = null;
    }
    const hasSameOwner = [...this.activeRuns.values()].some((item) => item.ownerId === entry.ownerId);
    if (!hasSameOwner) {
      const hasAnyOtherRun = this.activeRuns.size > 0;
      const keepIdleDefault = !removeCursors && !hasAnyOtherRun;
      const removed = this.cursors.releaseOwner(entry.ownerId, keepIdleDefault);
      if (removed.length > 0 && this.getStatus().running) {
        return this.request(
          { action: "remove_cursors", cursorIds: removed },
          this.configuration.getConfiguration(),
          this.sessionAbort.signal,
        ).then(() => undefined, () => undefined);
      }
    }
    return Promise.resolve();
  }
  private describe(executablePath: string): ComputerApplication {
    const resolved = this.permissions?.describe(executablePath) ?? computerApplicationSchema.parse({ id: randomUUID(), name: path.win32.basename(executablePath, ".exe"), executablePath, enabled: true });
    const existing = [...this.configuration.getConfiguration().applications, ...this.catalog.values()].find((value) => value.executablePath.toLowerCase() === resolved.executablePath.toLowerCase());
    const application = existing === undefined ? resolved : { ...existing, enabled: true };
    this.catalog.set(application.id, application); return application;
  }
  private access(application: ComputerApplication, configuration: ComputerUseConfiguration): "allowed" | "blocked" | "ask" {
    if (this.permissions !== null) return this.permissions.state(application);
    const matches = (value: ComputerApplication): boolean => value.enabled && value.executablePath.toLowerCase() === application.executablePath.toLowerCase();
    return configuration.blockedApplications.some(matches) ? "blocked" : configuration.accessMode === "all" || configuration.applications.some(matches) ? "allowed" : "ask";
  }
  private async resolveApplicationToOpen(name: string, configuration: ComputerUseConfiguration, signal: AbortSignal) {
    const listing = await this.list(configuration, signal, name);
    if (!listing.ok) return listing;
    return selectApplicationToOpen(name, listing.value.applications);
  }

  private async list(configuration: ComputerUseConfiguration, signal: AbortSignal, query?: string): Promise<ComputerResponse> {
    const generation = this.generation;
    const name = query ? applicationName(query) : "";
    const response = await this.request({ action: "list", ...(name ? { query: name } : {}) }, configuration, signal);
    if (!response.ok) return response;
    const metadata = z.object({
      windows: z.array(windowMetadataSchema).max(1000),
      runningApps: z.array(z.string()).max(160).default([]),
      registeredApps: z.array(z.string()).max(3).default([]),
    }).strict().parse(response.value);
    const { matches, candidates, running } = await discoverLaunchEntries(metadata, name, signal);
    signal.throwIfAborted();
    if (generation !== this.generation) return { ok: false, code: "COMPUTER_CONTROL_STOPPED" };
    const shortcuts = new Map<string, string>();
    for (const { executablePath, shortcut } of candidates) {
      try {
        const application = this.describe(executablePath);
        if (shortcut) shortcuts.set(application.id, shortcut);
      } catch (error) {
        if (error instanceof z.ZodError || (error instanceof Error && "code" in error
          && ["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"].includes(String(error.code)))) continue;
        throw error;
      }
    }
    const windows = [];
    for (const window of metadata.windows) {
      let application: ComputerApplication;
      try { application = this.describe(window.executablePath); } catch (error) {
        if (error instanceof Error && "code" in error && ["ENOENT", "EACCES", "EPERM"].includes(String(error.code))) continue;
        throw error;
      }
      const access = this.access(application, this.configuration.getConfiguration());
      if (access === "blocked" || (name && !matches(window.executablePath)
        && !application.name.toLowerCase().includes(name) && !shortcuts.has(application.id))) continue;
      const authorized = access === "allowed";
      const bounds = window.bounds;
      const screen = this.virtualDisplaySession?.physicalBounds;
      windows.push({
        windowId: window.windowId,
        applicationId: application.id,
        name: application.name,
        title: authorized ? window.title : "",
        authorized,
        ...(authorized && window.bounds !== undefined ? { bounds: window.bounds } : {}),
        ...(authorized && bounds && screen ? {
          isOnAiDisplay: window.state !== "minimized"
            && bounds.x + bounds.width / 2 >= screen.x && bounds.x + bounds.width / 2 < screen.x + screen.width
            && bounds.y + bounds.height / 2 >= screen.y && bounds.y + bounds.height / 2 < screen.y + screen.height,
        } : {}),
        ...(authorized && window.state !== undefined ? { state: window.state } : {}),
        ...(authorized && window.isForeground !== undefined ? { isForeground: window.isForeground } : {}),
      });
    }
    for (const application of configuration.applications) this.catalog.set(application.id, application);
    const visible = new Set(windows.map((window) => window.applicationId));
    const applications = [...this.catalog.values()].flatMap((value) => {
      const shortcut = shortcuts.get(value.id);
      if (name && !shortcut && !matches(value.executablePath) && !value.name.toLowerCase().includes(name)) return [];
      const access = this.access(value, this.configuration.getConfiguration());
      if (access === "blocked") return [];
      const inTray = !visible.has(value.id) && running.has(value.executablePath.toLowerCase());
      if (inTray) this.backgroundApps.add(value.id);
      else this.backgroundApps.delete(value.id);
      return [{ id: value.id, name: value.name, authorized: access === "allowed",
        ...(inTray ? { runningInBackground: true } : {}), ...(shortcut ? { shortcut } : {}) }];
    });
    const displays = this.presentation?.listDisplays().map((display) => ({
      ...display,
      ...(this.virtualDisplaySession?.displayIndex === display.displayIndex
        ? { isAiVirtualDisplay: true }
        : {}),
    }));
    return {
      ok: true,
      value: {
        windows,
        applications,
        ...(displays === undefined ? {} : { displays }),
      },
    };
  }
  private async launch(): Promise<ComputerUseStatus> {
    const generation = this.generation;
    if (process.platform !== "win32") throw controlError("CAPABILITY_UNAVAILABLE", "电脑控制目前支持 Windows。");
    const configuration = this.configuration.getConfiguration();
    if (!configuration.enabled) throw controlError("CONFLICT", "请先启用电脑控制。");
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-computer-"));
    const script = path.join(directory, "driver.ps1");
    const virtualDisplayScript = path.join(directory, "virtual-display.cs");
    await writeFile(script, `\uFEFF${driverSource.replace(/^\uFEFF/u, "")}`, { encoding: "utf8", mode: 0o600 });
    await writeFile(virtualDisplayScript, `\uFEFF${virtualDisplaySource.replace(/^\uFEFF/u, "")}`, { encoding: "utf8", mode: 0o600 });
    const pipeName = `aster-computer-${randomUUID()}`;
    const token = randomBytes(32).toString("hex");
    const executable = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    try {
      if (generation !== this.generation || !this.configuration.getConfiguration().enabled) throw controlError("PROCESS_CANCELLED", "电脑控制启动已取消。");
      await new Promise<void>((resolve, reject) => {
        const server = createServer(); this.server = server;
        const timeout = setTimeout(() => fail(controlError("PROCESS_TIMEOUT", "控制进程启动超时；如出现 UAC，请确认是否已允许。")), 120_000);
        const fail = (error: Error): void => {
          clearTimeout(timeout);
          if (this.rejectPending === fail) this.rejectPending = null;
          if (generation === this.generation) this.stop();
          reject(error);
        };
        this.rejectPending = fail;
        server.on("error", fail);
        server.on("connection", (socket) => {
          if (this.socket !== null || generation !== this.generation) { socket.destroy(); return; }
          let buffer = "";
          let frameBuffer = "";
          socket.setEncoding("utf8");
          socket.setTimeout(5000, () => socket.destroy());
          const processFrames = (): void => {
            if (this.socket !== socket || generation !== this.generation) return;
            if (frameBuffer.length > 24 * 1024 * 1024) {
              for (const pending of this.pendingResponses.values()) {
                pending.cleanup();
                pending.reject(new Error("电脑控制结果超过上限。"));
              }
              this.pendingResponses.clear();
              this.stop();
              return;
            }
            while (frameBuffer.includes("\n")) {
              if (this.socket !== socket || generation !== this.generation) return;
              const lineIndex = frameBuffer.indexOf("\n");
              const line = frameBuffer.slice(0, lineIndex).trim();
              frameBuffer = frameBuffer.slice(lineIndex + 1);
              if (line.length === 0) continue;
              let raw: unknown;
              try {
                raw = JSON.parse(line);
              } catch (error) {
                for (const pending of this.pendingResponses.values()) {
                  pending.cleanup();
                  pending.reject(error instanceof Error ? error : new Error("电脑控制响应无效。"));
                }
                this.pendingResponses.clear();
                this.stop();
                return;
              }
              const parsedEvent = driverEventSchema.safeParse(raw);
              if (parsedEvent.success) {
                if (parsedEvent.data.event === "annotations_cleared") {
                  this.annotationOwner = null;
                  this.cancelAnnotationAnimation();
                  try {
                    this.presentation?.clearAnnotations();
                  } catch {
                    // Keep control active even if overlay cleanup throws.
                  }
                } else {
                  try {
                    this.displayFrames.track(parsedEvent.data);
                    this.preview?.pushCursor({
                      ...(parsedEvent.data.cursorId === undefined ? {} : { cursorId: parsedEvent.data.cursorId }),
                      ...(parsedEvent.data.style === undefined ? {} : { style: parsedEvent.data.style }),
                      ...(parsedEvent.data.ownerTag === undefined || parsedEvent.data.ownerTag === null ? {} : { ownerTag: parsedEvent.data.ownerTag }),
                      screenX: parsedEvent.data.screenX,
                      screenY: parsedEvent.data.screenY,
                      label: parsedEvent.data.label ?? null,
                      pulse: parsedEvent.data.pulse,
                      visible: parsedEvent.data.visible,
                    });
                  } catch {
                    // Keep control active even if preview forwarding throws.
                  }
                }
                continue;
              }
              try {
                const parsed = responseSchema.parse(raw);
                const pending = this.pendingResponses.get(parsed.id);
                if (pending === undefined) {
                  throw new Error("电脑控制响应不匹配。");
                }
                this.pendingResponses.delete(parsed.id);
                pending.cleanup();
                pending.resolve(parsed);
              } catch (error) {
                for (const pending of this.pendingResponses.values()) {
                  pending.cleanup();
                  pending.reject(error instanceof Error ? error : new Error("电脑控制响应无效。"));
                }
                this.pendingResponses.clear();
                this.stop();
                return;
              }
            }
          };
          const receiveHandshake = (chunk: string): void => {
            if (generation !== this.generation) { socket.destroy(); return; }
            buffer += chunk;
            const newlineIndex = buffer.indexOf("\n");
            if (newlineIndex < 0) {
              if (buffer.length > 2048) { socket.destroy(); return; }
              return;
            }
            if (newlineIndex > 2048) { socket.destroy(); return; }
            const handshakeLine = buffer.slice(0, newlineIndex).trim();
            frameBuffer = buffer.slice(newlineIndex + 1);
            let value: unknown; try { value = JSON.parse(handshakeLine); } catch { socket.destroy(); return; }
            const ready = readySchema.safeParse(value);
            if (!ready.success || !timingSafeEqual(Buffer.from(ready.data.token), Buffer.from(token))) { socket.destroy(); return; }
            if (ready.data.elevated !== configuration.administrator) { socket.destroy(); fail(controlError("PERMISSION_DENIED", "控制进程权限与配置不符；请检查管理员模式。")); return; }
            socket.off("data", receiveHandshake); clearTimeout(timeout); this.rejectPending = null;
            socket.setTimeout(0);
            this.socket = socket; this.elevated = ready.data.elevated;
            socket.on("data", (dataChunk: string) => {
              frameBuffer += dataChunk;
              processFrames();
            });
            socket.on("error", () => { if (this.socket === socket) this.stop(); });
            socket.on("close", () => { if (this.socket === socket) this.stop(); });
            server.close(); this.server = null;
            resolve();
            if (frameBuffer.length > 0) processFrames();
          };
          socket.on("data", receiveHandshake); socket.on("error", () => socket.destroy());
        });
        server.listen(`\\\\.\\pipe\\${pipeName}`, () => {
          const args = [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            "-PipeName",
            pipeName,
            "-Token",
            token,
            "-VirtualDisplayPath",
            virtualDisplayScript,
            "-HostPid",
            String(process.pid),
            "-ShowAiCursor",
            configuration.showAiCursor ? "1" : "0",
            "-WorkspaceMode", configuration.workspaceMode,
          ];
          if (configuration.administrator) {
            const quotedArgs = args.map((value) => psQuote(`"${value}"`)).join(",");
            const launcher = `Start-Process -FilePath ${psQuote(executable)} -ArgumentList @(${quotedArgs}) -Verb RunAs -WindowStyle Hidden -ErrorAction Stop | Out-Null`;
            this.process = spawn(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(launcher, "utf16le").toString("base64")], { windowsHide: true, stdio: "ignore" });
            this.process.once("exit", (code) => { if (code !== 0 && this.socket === null) fail(controlError("PERMISSION_DENIED", "管理员启动被取消或失败，请在设置中重试。")); });
          } else {
            this.process = spawn(executable, args, { windowsHide: true, stdio: "ignore" });
            const child = this.process;
            child.once("exit", () => { if (this.process !== child) return; if (this.socket === null) fail(controlError("PROCESS_FAILED", "电脑控制进程未能启动。")); else this.stop(); });
          }
          this.process.once("error", fail);
        });
      });
      if (configuration.workspaceMode === "virtual_display") {
        await this.configureVirtualDisplaySession(configuration);
      } else {
        this.virtualDisplaySession = null;
      }
      return this.getStatus();
    } finally {
      // PowerShell loads both sources before configure completes; clean temp files immediately afterward.
      await rm(directory, { recursive: true, force: true });
    }
  }
  private cancelAnnotationAnimation(): void {
    const current = this.annotationAnimationAbort;
    if (current !== null) {
      this.annotationAnimationAbort = null;
      current.abort();
    }
  }
  private waitForAnnotationAnimation(
    durationMs: number,
    runSignal: AbortSignal,
    animSignal: AbortSignal,
  ): Promise<void> {
    if (durationMs <= 0 || runSignal.aborted || animSignal.aborted || this.sessionAbort.signal.aborted) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        runSignal.removeEventListener("abort", done);
        animSignal.removeEventListener("abort", done);
        this.sessionAbort.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, durationMs);
      runSignal.addEventListener("abort", done, { once: true });
      animSignal.addEventListener("abort", done, { once: true });
      this.sessionAbort.signal.addEventListener("abort", done, { once: true });
    });
  }
  private syncPreviewState(): void {
    if (this.virtualDisplaySession === null || this.preview === null) return;
    this.preview.updateState({
      displayId: this.virtualDisplaySession.displayId,
      source: this.virtualDisplaySession.source,
      backendLabel: this.driverProvider.backendLabel,
      physicalBounds: this.virtualDisplaySession.physicalBounds,
      relocatedWindowCount: this.virtualDisplaySession.relocatedWindowCount,
    });
  }
  private async resolveElectronDisplay(physicalBounds: { x: number; y: number; width: number; height: number }): Promise<ScreenDisplayInfo | null> {
    if (this.presentation === null) return null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const displays = this.presentation.listDisplays();
      const nonPrimary = displays.filter((display) => !display.primary);
      if (nonPrimary.length > 0) {
        const matched = nonPrimary.find((display) => (
          Math.abs(display.bounds.x * display.scaleFactor - physicalBounds.x) <= 24
          && Math.abs(display.bounds.y * display.scaleFactor - physicalBounds.y) <= 24
        )) ?? (nonPrimary.length === 1 ? nonPrimary[0] : undefined);
        if (matched !== undefined) return matched;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  }
  private async configureVirtualDisplaySession(configuration: ComputerUseConfiguration, launchPath?: string): Promise<string | undefined> {
    const background = configuration.workspaceMode === "background";
    const generation = this.generation;
    const response = await this.request(
      {
        action: "configure_session",
        workspaceMode: configuration.workspaceMode,
        virtualDisplayResolution: configuration.virtualDisplayResolution,
        autoReturnWindowsOnStop: configuration.autoReturnWindowsOnStop,
        showAiCursor: configuration.showAiCursor,
      },
      configuration,
      this.sessionAbort.signal,
      launchPath,
    );
    if (!response.ok) {
      if (background) return response.code;
      this.stop();
      throw controlError(
        "CONFLICT",
        response.code === "VIRTUAL_DISPLAY_DRIVER_MISSING"
          ? this.driverProvider.missingGuidance
          : response.code === "VIRTUAL_DISPLAY_EXTEND_FAILED"
            ? "Windows 未将 Parsec 复制屏切换为独立扩展屏，已取消挂载。"
            : "虚拟副屏挂载失败，请重试或切换回共享桌面模式。",
      );
    }
    const parsed = virtualDisplayConfigureResultSchema.parse(response.value);
    const vd = parsed.virtualDisplay;
    if (!vd?.active) return "VIRTUAL_DISPLAY_SETUP_FAILED";
    const electronDisplay = await this.resolveElectronDisplay(vd.bounds);
    if (generation !== this.generation) return "COMPUTER_CONTROL_STOPPED";
    this.virtualDisplaySession = {
      source: vd.source,
      driverIndex: vd.driverIndex,
      displayIndex: electronDisplay?.displayIndex ?? null,
      displayId: electronDisplay?.displayId ?? null,
      physicalBounds: vd.bounds,
      relocatedWindowCount: vd.relocatedWindowCount,
    };
    // The embedded desktop and conversation previews subscribe on demand.
  }
  private request(
    command:
      | Record<string, unknown>
      | { action: "identify"; windowId: string }
      | { action: "set_annotations"; count: number }
      | { action: "return_windows" }
      | { action: "upsert_cursor"; label: string }
      | { action: "animate_cursor_path"; keyframes: AnnotationCursorKeyframe[] }
      | { action: "remove_cursors"; cursorIds: string[] }
      | {
          action: "configure_session";
          workspaceMode: ComputerUseConfiguration["workspaceMode"];
          virtualDisplayResolution: ComputerUseConfiguration["virtualDisplayResolution"];
          autoReturnWindowsOnStop: boolean;
          showAiCursor: boolean;
        },
    configuration: ComputerUseConfiguration,
    signal: AbortSignal,
    expectedExecutablePath?: string,
    cursor?: CursorDescriptor,
    reuseExisting = false,
  ): Promise<ComputerResponse> {
    return new Promise((resolve, reject) => {
      if (this.stoppedRuns.has(signal)) { resolve({ ok: false, code: "COMPUTER_CONTROL_STOPPED" }); return; }
      if (!configuration.enabled) { resolve({ ok: false, code: "COMPUTER_USE_DISABLED" }); return; }
      if (configuration.administrator !== this.elevated) { resolve({ ok: false, code: "COMPUTER_PERMISSION_CHANGED" }); return; }
      const socket = this.socket;
      if (socket === null) { reject(controlError("CONFLICT", "电脑控制未启动。")); return; }
      const id = randomUUID();
      const cleanup = (): void => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        this.pendingResponses.delete(id);
      };
      const fail = (error: Error): void => { cleanup(); reject(error); };
      const abort = (): void => {
        const shouldStopSession = signal === this.sessionAbort.signal || (!this.keepDisplayConnected && this.activeRuns.size <= 1);
        fail(controlError("PROCESS_CANCELLED", "电脑操作已取消；不会自动重放。"));
        if (shouldStopSession) this.stop();
        else this.handleRunAborted(signal);
      };
      const timeout = setTimeout(() => {
        if (command.action === "sample_window") {
          fail(controlError("PROCESS_TIMEOUT", "窗口采样超时。"));
          return;
        }
        fail(controlError("PROCESS_TIMEOUT", "电脑操作超时；控制进程已断开，不会自动重放。"));
        this.stop();
      }, 25_000);
      // A sent request still owns one reply. Drain that ID even when the run no longer wants it.
      const readOnly = ["list", "identify", "observe", "screenshot", "sample_window", "capture_screen", "displays"].includes(String(command.action));
      const pending: PendingResponse = { id, ownerSignal: signal, readOnly, resolve, reject, cleanup,
        detach: () => { pending.ownerSignal = null; signal.removeEventListener("abort", abort); } };
      this.pendingResponses.set(id, pending);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) { abort(); return; }
      const applications = [...(this.permissions?.grants() ?? configuration.applications), ...[...this.catalog.values()].filter((value) => this.access(value, configuration) === "allowed").map((value) => ({ ...value, enabled: true }))];
      const envelope: Record<string, unknown> = {
        ...(command.action === "launch" && configuration.workspaceMode === "virtual_display"
          && "applicationId" in command && typeof command.applicationId === "string"
          && (reuseExisting || this.backgroundApps.has(command.applicationId)) ? { activateExisting: true } : {}),
        backgroundOnly: configuration.workspaceMode === "background",
        id,
        command,
        applications,
        accessMode: configuration.accessMode,
        blockedApplications: configuration.blockedApplications,
        ...(expectedExecutablePath === undefined ? {} : { expectedExecutablePath }),
        ...(cursor === undefined ? {} : {
          cursor: {
            cursorId: cursor.cursorId,
            ownerId: cursor.ownerId,
            style: cursor.style,
            ownerTag: cursor.ownerTag,
          },
        }),
      };
      socket.write(`${JSON.stringify(envelope)}\n`);
    });
  }
}
