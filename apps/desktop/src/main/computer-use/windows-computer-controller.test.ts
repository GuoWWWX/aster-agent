import { EventEmitter } from "node:events";
import { createConnection, type Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { computerUseArgumentsSchema, DEFAULT_COMPUTER_USE_CONFIGURATION, type ComputerUseConfiguration } from "@agent/protocol";
const native = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: native.spawn }));
import { WindowsComputerController } from "./windows-computer-controller.js";
import type { ScreenPresentationPort } from "../windows/screen-annotation-overlay.js";
import type { VirtualDisplayPreviewPort } from "../windows/virtual-display-preview.js";
import { toMainAgentError } from "@agent/core";

const controllers: WindowsComputerController[] = [];
const sockets: Socket[] = [];
afterEach(() => { controllers.splice(0).forEach((value) => value.stop()); sockets.splice(0).forEach((value) => value.destroy()); vi.restoreAllMocks(); });
function fixture(
  permissions: ConstructorParameters<typeof WindowsComputerController>[1] = null,
  presentation: ScreenPresentationPort | null = null,
  preview: VirtualDisplayPreviewPort | null = null,
) {
  native.spawn.mockReset();
  let configuration: ComputerUseConfiguration = { ...structuredClone(DEFAULT_COMPUTER_USE_CONFIGURATION), enabled: true,
    applications: [{ id: "11111111-1111-4111-8111-111111111111", name: "Editor", executablePath: "C:\\Editor.exe", enabled: true }] };
  const requests: { id: string; command: unknown; applications: unknown; expectedExecutablePath?: string | undefined; cursor?: { cursorId: string; ownerId: string; style: string; ownerTag: string } | undefined }[] = [];
  const cursorOps: { id: string; command: unknown; cursor?: { cursorId: string; ownerId: string; style: string; ownerTag: string } | undefined }[] = [];
  let peer: Socket | undefined;
  native.spawn.mockImplementation((_file: string, args: string[]) => {
    const child = new EventEmitter(); Object.assign(child, { kill: vi.fn(() => { child.emit("exit", 0); return true; }) });
    expect(args.slice(-2)).toEqual(["-WorkspaceMode", configuration.workspaceMode]);
    const pipe = args[args.indexOf("-PipeName") + 1]; const token = args[args.indexOf("-Token") + 1];
    peer = createConnection(`\\\\.\\pipe\\${pipe}`); sockets.push(peer); peer.setEncoding("utf8");
    peer.once("connect", () => peer?.write(`${JSON.stringify({ token, elevated: false })}\n`));
    let buffer = "";
    peer.on("data", (chunk: string) => { buffer += chunk; while (buffer.includes("\n")) {
      const index = buffer.indexOf("\n"); const request = z.object({ id: z.string(), command: z.object({ action: z.string() }).passthrough(), applications: z.unknown(), activateExisting: z.boolean().optional(), expectedExecutablePath: z.string().optional(), cursor: z.object({ cursorId: z.string(), ownerId: z.string(), style: z.string(), ownerTag: z.string() }).optional() }).parse(JSON.parse(buffer.slice(0, index))); buffer = buffer.slice(index + 1);
      if (request.command.action === "identify") peer?.write(`${JSON.stringify({ id: request.id, ok: true, value: { executablePath: "C:\\Editor.exe" } })}\n`);
      else if (request.command.action === "upsert_cursor" || request.command.action === "remove_cursors" || request.command.action === "animate_cursor_path") {
        cursorOps.push({ id: request.id, command: request.command, cursor: request.cursor });
        peer?.write(`${JSON.stringify({ id: request.id, ok: true, value: { ok: true } })}\n`);
      } else requests.push(request);
    } });
    return child;
  });
  const controller = new WindowsComputerController({ getConfiguration: () => configuration }, permissions, presentation, preview); controllers.push(controller);
  return {
    controller,
    requests,
    cursorOps,
    disconnect: () => peer?.destroy(),
    sendEvent: (payload: unknown) => peer?.write(`${JSON.stringify(payload)}\n`),
    failOperation: (index: number, code: string) => peer?.write(`${JSON.stringify({ id: requests[index]?.id, ok: false, code })}\n`),
    reply: (index: number, value: unknown = { windows: [] }) => peer?.write(`${JSON.stringify({ id: requests[index]?.id, ok: true, value })}\n`),
    config: () => configuration,
    set: (value: Partial<ComputerUseConfiguration>) => { configuration = { ...configuration, ...value }; },
  };
}
describe.runIf(process.platform === "win32")("Windows computer transport", () => {
  it("rejects an entire mixed batch before any input and never falls back to physical clicks in background", async () => {
    const f = fixture();
    f.set({ workspaceMode: "background" });
    const signal = new AbortController().signal;
    const status = await f.controller.start();
    expect(status).toMatchObject({ workspaceMode: "background", virtualDisplay: { active: false } });
    const step = { action: "act_element", elementId: "e1", fallbackToClick: true } as const;
    for (const action of [
      { action: "focus" }, { ...step, operation: "focus" }, { action: "paste", text: "example" },
      { action: "sequence", steps: [step, { action: "click", x: 1, y: 1 }] },
    ]) {
      expect(await f.controller.execute(computerUseArgumentsSchema.parse({ ...action, windowId: "123" }), signal))
        .toMatchObject({ ok: false, code: "BACKGROUND_INPUT_REQUIRED" });
    }
    expect(f.requests).toHaveLength(0);
    const pending = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "sequence", windowId: "123", steps: [step, { action: "wait", durationMs: 60 }], screenshotAfter: true,
    }), signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.command).toMatchObject({
      steps: [{ action: "act_element", fallbackToClick: false }, { action: "wait" }], screenshotAfter: true,
    });
    f.reply(0, { performed: true });
    expect(await pending).toMatchObject({ ok: true });
  });

  it("mounts a display only for an authorized background launch and keeps the session if unavailable", async () => {
    const f = fixture();
    f.set({ workspaceMode: "background" });
    const signal = new AbortController().signal;
    await f.controller.start();
    expect(f.requests).toHaveLength(0);
    const open = (applicationId: string) => f.controller.execute({ action: "launch", applicationId }, signal);
    expect(await open("22222222-2222-4222-8222-222222222222")).toMatchObject({ ok: false });
    expect(f.requests).toHaveLength(0);
    const pending = open("11111111-1111-4111-8111-111111111111");
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.command).toMatchObject({ action: "configure_session", workspaceMode: "background" });
    f.failOperation(0, "VIRTUAL_DISPLAY_DRIVER_MISSING");
    expect(await pending).toMatchObject({ ok: false, code: "VIRTUAL_DISPLAY_DRIVER_MISSING" });
    expect(f.controller.getStatus().running).toBe(true);
    expect(f.requests).toHaveLength(1);
  });
  it("reuses a lazy secondary display and never retries an unconfirmed launch", async () => {
    const f = fixture();
    f.set({ workspaceMode: "background" });
    const signal = new AbortController().signal;
    await f.controller.start();
    const command = { action: "launch", applicationId: "11111111-1111-4111-8111-111111111111" } as const;
    const pending = f.controller.execute(command, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const bounds = { x: 1600, y: 0, width: 1280, height: 720 };
    f.reply(0, { virtualDisplay: { active: true, source: "secondary_monitor", driverIndex: -1, bounds,
      workArea: bounds, relocatedWindowCount: 0 } });
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[1]?.command).toEqual(command);
    f.reply(1, { launched: true, placement: "unconfirmed" });
    expect(await pending).toMatchObject({ ok: true, value: { placement: "unconfirmed" } });
    expect(f.requests).toHaveLength(2);
    expect(f.controller.getStatus().virtualDisplay).toMatchObject({ active: true, previewOpen: false });
    const next = f.controller.execute(command, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    expect(f.requests[2]?.command).toEqual(command);
    f.failOperation(2, "BACKGROUND_ALREADY_OPEN");
    expect(await next).toMatchObject({ ok: false, code: "BACKGROUND_ALREADY_OPEN" });
    f.controller.stop();
    expect(f.controller.getStatus().virtualDisplay?.active).toBe(false);
  });
  it("streams only an authorized window and stops on run release", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    f.set({ liveWindowVision: true });
    await f.controller.start();
    const observe = f.controller.execute({ action: "observe", windowId: "123" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.reply(0, { elements: [] });
    await observe;
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[1]).toMatchObject({ command: { action: "sample_window", windowId: "123" }, expectedExecutablePath: "C:\\Editor.exe" });
    const preview = f.controller.peekLiveFrame(signal);
    f.reply(1, { data: "test", width: 120, height: 45 });
    expect(await preview).toMatchObject({ windowId: "123", value: { data: "test" } });
    expect(await f.controller.takeLiveFrame(signal)).toMatchObject({ windowId: "123", value: { data: "test" } });
    f.controller.releaseRun(signal);
    expect(await f.controller.takeLiveFrame(signal)).toBeNull();
  });

  it("releases only Run ownership and never automatically stops control on completion", async () => {
    const f = fixture(); const signal = new AbortController().signal; const other = new AbortController().signal;
    await f.controller.start(); f.controller.releaseRun(signal);
    expect(f.controller.getStatus().running).toBe(true);
    await f.controller.execute({ action: "start" }, signal);
    f.controller.releaseRun(other); expect(f.controller.getStatus().running).toBe(true);
    f.controller.releaseRun(signal); expect(f.controller.getStatus().running).toBe(true);
    await f.controller.execute({ action: "start" }, other);
    f.controller.releaseRun(signal); expect(f.controller.getStatus().running).toBe(true);
  });
  it("supports concurrent multi-conversation multi-window control with distinct cursors while guarding unattached stops", async () => {
    const f = fixture();
    const conv1 = new AbortController().signal;
    const conv2 = new AbortController().signal;
    const bystander = new AbortController().signal;
    const ctx1 = { conversationId: "11111111-1111-4111-8111-111111111111" };
    const ctx2 = { conversationId: "22222222-2222-4222-8222-222222222222" };

    expect(await f.controller.execute({ action: "start" }, conv1, ctx1)).toMatchObject({ ok: true, value: { running: true } });
    expect(await f.controller.execute({ action: "start" }, conv2, ctx2)).toMatchObject({ ok: true, value: { running: true } });
    expect(f.controller.getStatus().activeCursors).toHaveLength(2);
    const styles = new Set(f.controller.getStatus().activeCursors?.map((c) => c.style));
    expect(styles.size).toBe(2);

    // Concurrent calls targeting different windows dispatch in parallel and can complete out-of-order.
    const win1Obs = f.controller.execute({ action: "observe", windowId: "123" }, conv1, ctx1);
    const win2Obs = f.controller.execute({ action: "observe", windowId: "456" }, conv2, ctx2);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[0]?.cursor?.cursorId).not.toBe(f.requests[1]?.cursor?.cursorId);
    expect(f.requests[0]?.cursor?.style).not.toBe(f.requests[1]?.cursor?.style);
    f.reply(1, { elements: [] });
    f.reply(0, { elements: [] });
    expect(await win2Obs).toMatchObject({ ok: true });
    expect(await win1Obs).toMatchObject({ ok: true });

    // Unattached bystanders cannot stop the active multi-conversation session.
    expect(await f.controller.execute({ action: "stop" }, bystander)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_BUSY" });
    expect(f.controller.getStatus().running).toBe(true);

    // Stopping conv1 detaches only conv1 and removes its cursor while keeping conv2 alive.
    expect(await f.controller.execute({ action: "stop" }, conv1, ctx1)).toMatchObject({ ok: true, value: { running: true } });
    expect(f.cursorOps.some((op) => (op.command as { action: string }).action === "remove_cursors")).toBe(true);
    expect(await f.controller.execute({ action: "observe", windowId: "123" }, conv1, ctx1)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    expect(f.controller.getStatus().activeCursors).toHaveLength(1);

    // Stopping the last remaining Run tears down the session.
    expect(await f.controller.execute({ action: "stop" }, conv2, ctx2)).toMatchObject({ ok: true, value: { running: false } });
    expect(await f.controller.execute({ action: "start" }, conv2, ctx2)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
  });

  it("allocates distinct cursor styles for one conversation across multiple windows or explicit cursorId slots", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    const ctx = { conversationId: "11111111-1111-4111-8111-111111111111" };
    await f.controller.execute({ action: "start" }, signal, ctx);

    const w1 = f.controller.execute({ action: "observe", windowId: "123" }, signal, ctx);
    const w2 = f.controller.execute({ action: "observe", windowId: "456" }, signal, ctx);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[0]?.cursor?.cursorId).toBe("conv:11111111-1111-4111-8111-111111111111:primary");
    expect(f.requests[1]?.cursor?.cursorId).toBe("conv:11111111-1111-4111-8111-111111111111:win:456");
    expect(f.requests[0]?.cursor?.style).not.toBe(f.requests[1]?.cursor?.style);
    f.reply(0, { elements: [] });
    f.reply(1, { elements: [] });
    await Promise.all([w1, w2]);

    const cLeft = f.controller.execute({ action: "click", windowId: "123", x: 10, y: 10, button: "left", count: 1, cursorId: "left" }, signal, ctx);
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    f.reply(2, { performed: true });
    await cLeft;
    expect(f.requests[2]?.cursor?.cursorId).toBe("conv:11111111-1111-4111-8111-111111111111:slot:left");
    expect(f.requests[2]?.command).not.toHaveProperty("cursorId");
  });
  it("stops on Run cancellation between operations and detaches the old cancellation listener", async () => {
    const f = fixture(); const owner = new AbortController();
    await f.controller.execute({ action: "start" }, owner.signal);
    owner.abort(); expect(f.controller.getStatus().running).toBe(false);
    const next = new AbortController(); await f.controller.execute({ action: "start" }, next.signal);
    f.controller.releaseRun(next.signal); await f.controller.start();
    next.abort(); expect(f.controller.getStatus().running).toBe(true);
  });
  it("lets the agent start the configured session and stop without settings-page actions", async () => {
    const f = fixture(); const signal = new AbortController().signal;
    expect(await f.controller.execute({ action: "status" }, signal)).toMatchObject({ ok: true, value: { running: false } });
    expect(await f.controller.execute({ action: "start" }, signal)).toMatchObject({ ok: true, value: { running: true, elevated: false } });
    expect(await f.controller.execute({ action: "start" }, signal)).toMatchObject({ ok: true });
    expect(native.spawn).toHaveBeenCalledOnce();
    expect(await f.controller.execute({ action: "stop" }, signal)).toMatchObject({ ok: true, value: { running: false } });
    expect(await f.controller.execute({ action: "start" }, signal)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    expect(native.spawn).toHaveBeenCalledOnce();
    expect(await f.controller.execute({ action: "start" }, new AbortController().signal)).toMatchObject({ ok: true });
    expect(native.spawn).toHaveBeenCalledTimes(2);
  });
  it("cannot rejoin or restart a session after emergency stop in the same run", async () => {
    const f = fixture(); const signal = new AbortController().signal;
    await f.controller.execute({ action: "start" }, signal); f.disconnect();
    await vi.waitFor(() => expect(f.controller.getStatus().running).toBe(false));
    expect(await f.controller.execute({ action: "start" }, signal)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    await f.controller.start();
    expect(await f.controller.execute({ action: "list" }, signal)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    expect(await f.controller.execute({ action: "start" }, signal)).toMatchObject({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
    expect(native.spawn).toHaveBeenCalledTimes(2);
  });
  it("cancels agent startup while waiting for the native handshake", async () => {
    const f = fixture(); const abort = new AbortController();
    native.spawn.mockImplementation(() => Object.assign(new EventEmitter(), { kill: vi.fn() }));
    const starting = f.controller.execute({ action: "start" }, abort.signal);
    const rejected = expect(starting).rejects.toMatchObject({ code: "PROCESS_CANCELLED" });
    await vi.waitFor(() => expect(native.spawn).toHaveBeenCalledOnce()); abort.abort(); await rejected;
    expect(f.controller.getStatus().running).toBe(false); expect(native.spawn).toHaveBeenCalledOnce();
  });
  it("serializes the owning Run's operations and transfers only current allowlist facts", async () => {
    const f = fixture(); const signal = new AbortController().signal; await f.controller.start();
    expect(f.controller.getStatus()).toMatchObject({ running: true, elevated: false });
    const first = f.controller.execute({ action: "list" }, signal);
    const second = f.controller.execute({ action: "observe", windowId: "123" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.applications).toEqual([expect.objectContaining({ executablePath: "C:\\Editor.exe" })]); f.reply(0); await first;
    await vi.waitFor(() => expect(f.requests).toHaveLength(2)); f.reply(1); await second;
    f.controller.stop(); expect(f.controller.getStatus().running).toBe(false);
    expect(await f.controller.execute({ action: "list" }, new AbortController().signal)).toEqual({ ok: false, code: "COMPUTER_START_REQUIRED" });
    expect(native.spawn).toHaveBeenCalledOnce();
  });
  it("denies revoked configuration and never starts implicitly from a read operation", async () => {
    const f = fixture(); f.set({ enabled: false });
    expect(await f.controller.execute({ action: "list" }, new AbortController().signal)).toEqual({ ok: false, code: "COMPUTER_USE_DISABLED" });
    f.set({ enabled: true, administrator: true });
    expect(await f.controller.execute({ action: "list" }, new AbortController().signal)).toEqual({ ok: false, code: "ADMINISTRATOR_START_REQUIRED" });
    expect(native.spawn).not.toHaveBeenCalled();
  });
  it("cancels pending input, disconnects the helper and does not replay queued aborted input", async () => {
    const f = fixture(); await f.controller.start(); const abort = new AbortController();
    const pending = f.controller.execute({ action: "type", windowId: "123", text: "one" }, abort.signal);
    const rejected = expect(pending).rejects.toMatchObject({ code: "PROCESS_CANCELLED" });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1)); abort.abort(); await rejected;
    expect(f.controller.getStatus().running).toBe(false);
    await expect(f.controller.execute({ action: "type", windowId: "123", text: "two" }, abort.signal)).rejects.toThrow();
    expect(f.requests).toHaveLength(1);
  });
  it("uses the UAC launcher only on explicit startup and reports rejected elevation", async () => {
    const f = fixture(); f.set({ administrator: true });
    native.spawn.mockImplementation((_file: string, args: string[]) => {
      const script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1]!, "base64").toString("utf16le");
      expect(script).toContain("-Verb RunAs -WindowStyle Hidden");
      const child = new EventEmitter(); Object.assign(child, { kill: vi.fn() }); queueMicrotask(() => child.emit("exit", 1)); return child;
    });
    const error: unknown = await f.controller.start().catch((reason: unknown) => reason);
    expect(toMainAgentError(error, { operation: "ipc:computer_use.start" })).toMatchObject({ code: "PERMISSION_DENIED", message: "管理员启动被取消或失败，请在设置中重试。" });
    expect(f.controller.getStatus()).toMatchObject({ running: false, elevated: false });
  });
  it("cancels pending and queued actions when the helper exits through the emergency key", async () => {
    const f = fixture(); await f.controller.start();
    const pending = f.controller.execute({ action: "type", windowId: "123", text: "one" }, new AbortController().signal);
    const rejected = expect(pending).rejects.toMatchObject({ code: "PROCESS_CANCELLED" });
    const queued = f.controller.execute({ action: "type", windowId: "123", text: "two" }, new AbortController().signal);
    const rejectedQueued = expect(queued).rejects.toMatchObject({ code: "PROCESS_CANCELLED" });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1)); f.disconnect(); await rejected;
    await rejectedQueued;
    expect(f.controller.getStatus()).toMatchObject({ running: false, elevated: false });
    expect(f.requests).toHaveLength(1); expect(native.spawn).toHaveBeenCalledOnce();
  });
  it("keeps the control session alive when ordinary user input changes focus or holds a modifier", async () => {
    const f = fixture(); const signal = new AbortController().signal; await f.controller.start();
    for (const code of ["USER_INPUT_ACTIVE", "FOCUS_CHANGED", "WINDOW_OCCLUDED"]) {
      const index = f.requests.length;
      const operation = f.controller.execute({ action: "click", windowId: "123", x: 12, y: 12, button: "left", count: 1 }, signal);
      await vi.waitFor(() => expect(f.requests).toHaveLength(index + 1)); f.failOperation(index, code);
      expect(await operation).toMatchObject({ ok: false, code }); expect(f.controller.getStatus().running).toBe(true);
    }
    const resumed = f.controller.execute({ action: "list" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(4)); f.reply(3); expect(await resumed).toMatchObject({ ok: true });
    expect(native.spawn).toHaveBeenCalledOnce();
  });
  it("lists stable software identities without leaking unapproved window titles or executable paths", async () => {
    const f = fixture(); const signal = new AbortController().signal; f.set({ applications: [] }); await f.controller.start();
    let applicationId = "";
    for (let index = 0; index < 2; index++) {
      const listing = f.controller.execute({ action: "list" }, signal);
      await vi.waitFor(() => expect(f.requests).toHaveLength(index + 1));
      f.reply(index, { windows: [{ windowId: "123", title: "private contents", executablePath: "C:\\Editor.exe" }] });
      const result = await listing; expect(JSON.stringify(result)).not.toContain("private contents"); expect(JSON.stringify(result)).not.toContain("Editor.exe");
      if (!result.ok) throw new Error(result.code);
      const windows = z.object({ windows: z.array(z.object({ applicationId: z.string(), authorized: z.boolean() })) }).parse(result.value).windows;
      expect(windows[0]?.authorized).toBe(false);
      if (index === 0) applicationId = windows[0]!.applicationId; else expect(windows[0]?.applicationId).toBe(applicationId);
    }
    expect(await f.controller.execute({ action: "observe", windowId: "123" }, signal)).toMatchObject({ ok: false, code: "APPLICATION_ACCESS_DENIED" });
    expect(f.requests).toHaveLength(2);
  });
  it.each([true, false])("discovers a tray app once and requires in-chat authorization before activation (allowed=%s)", async (allow) => {
    const app = { id: "22222222-2222-4222-8222-222222222222", name: "Chat", executablePath: "C:\\Chat.exe", enabled: true };
    let granted = false;
    const authorize = vi.fn(() => { granted = allow; return Promise.resolve(granted); });
    const f = fixture({
      describe: () => app, state: () => granted ? "allowed" : "ask", authorize,
      grants: () => granted ? [app] : [], clearSession: vi.fn(),
    });
    f.set({ workspaceMode: "virtual_display", applications: [] });
    const starting = f.controller.start();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const bounds = { x: 3072, y: 1069, width: 1920, height: 1080 };
    f.reply(0, { virtualDisplay: { active: true, source: "virtual_driver", driverIndex: 0, bounds,
      workArea: bounds, relocatedWindowCount: 0 } });
    await starting;
    const context = { conversationId: "33333333-3333-4333-8333-333333333333" };
    const signal = new AbortController().signal;
    const listing = f.controller.execute({ action: "list", query: "Chat" }, signal, context);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[1]?.command).toEqual({ action: "list", query: "chat" });
    f.reply(1, { windows: [], runningApps: [app.executablePath], registeredApps: [app.executablePath] });
    const response = await listing;
    expect(response).toMatchObject({ ok: true, value: { windows: [], applications: [
      { id: app.id, name: "Chat", authorized: false, runningInBackground: true },
    ] } });
    expect(JSON.stringify(response)).not.toContain("Chat.exe");
    expect(authorize).not.toHaveBeenCalled();
    const launch = f.controller.execute({ action: "launch", applicationId: app.id }, signal, context);
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledWith(app, expect.any(AbortSignal), context));
    if (!allow) {
      expect(await launch).toEqual({ ok: false, code: "APPLICATION_ACCESS_DENIED" });
      expect(f.requests).toHaveLength(2);
      return;
    }
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    expect(f.requests[2]).toMatchObject({ command: { action: "launch", applicationId: app.id }, activateExisting: true });
    expect(f.requests[2]?.applications).toContainEqual(app);
    f.reply(2, { launched: true, placement: "secondary", windowId: "24" });
    expect(await launch).toMatchObject({ ok: true, value: { placement: "secondary" } });
  });

  it.each(["session", "deny", "cancel", "stop-window"] as const)("waits for software approval and continues the same named open (%s)", async (decision) => {
    const app = { id: "22222222-2222-4222-8222-222222222222", name: "QQ", executablePath: "C:\\QQ.exe", enabled: true };
    let granted = false;
    const answer = Promise.withResolvers<boolean>();
    const authorize = vi.fn(async (_app: typeof app, signal: AbortSignal) => {
      try {
        granted = await answer.promise;
        signal.throwIfAborted();
        return granted;
      } finally {
        if (signal.aborted) granted = false;
      }
    });
    const f = fixture({
      describe: () => app, state: () => granted ? "allowed" : "ask", authorize,
      grants: () => granted ? [app] : [], clearSession: vi.fn(),
    });
    f.set({ workspaceMode: "virtual_display", applications: [] });
    const starting = f.controller.start();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const bounds = { x: 3072, y: 1069, width: 1920, height: 1080 };
    f.reply(0, { virtualDisplay: { active: true, source: "virtual_driver", driverIndex: 0, bounds,
      workArea: bounds, relocatedWindowCount: 0 } });
    await starting;
    const context = { conversationId: "33333333-3333-4333-8333-333333333333" };
    const controller = new AbortController();
    const operation = f.controller.execute({ action: "open_application", applicationName: "QQ", desktop: "virtual" }, controller.signal, context);
    const cancelled = operation.catch((error: unknown) => error);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    expect(f.requests[1]?.command).toEqual({ action: "list", query: "qq" });
    f.reply(1, { windows: [], runningApps: [app.executablePath] });
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
    expect(f.requests).toHaveLength(2);
    if (decision === "stop-window") {
      await f.controller.stopWindowRun(controller.signal);
      answer.resolve(true);
      expect(await cancelled).toEqual({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
      expect(granted).toBe(false);
      expect(controller.signal.aborted).toBe(false);
      expect(f.controller.getStatus().virtualDisplay?.active).toBe(true);
      expect(f.requests).toHaveLength(2);
      return;
    }
    if (decision === "cancel") {
      controller.abort();
      answer.resolve(false);
      expect(await cancelled).toMatchObject({ name: "AbortError" });
      expect(f.requests).toHaveLength(2);
      return;
    }
    answer.resolve(decision === "session");
    if (decision === "deny") {
      expect(await operation).toEqual({ ok: false, code: "APPLICATION_ACCESS_DENIED" });
      expect(f.requests).toHaveLength(2);
      return;
    }
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    expect(f.requests[2]).toMatchObject({ command: { action: "launch", applicationId: app.id }, activateExisting: true });
    f.reply(2, { launched: true, placement: "secondary", windowId: "24" });
    expect(await operation).toMatchObject({ ok: true, value: { placement: "secondary" } });
  });

  it("omits blocked background programs and preserves stable IDs through the visible transition", async () => {
    const blocked = { id: "22222222-2222-4222-8222-222222222222", name: "Hidden", executablePath: "C:\\Hidden.exe", enabled: true };
    const f = fixture();
    f.set({ applications: [], blockedApplications: [blocked] });
    await f.controller.start();
    const signal = new AbortController().signal;
    const first = f.controller.execute({ action: "list" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.reply(0, { windows: [], runningApps: [blocked.executablePath, "C:\\Chat.exe"] });
    const listing = await first;
    if (!listing.ok) throw new Error(listing.code);
    const apps = z.array(z.object({ id: z.uuid(), name: z.string() })).parse(listing.value.applications);
    expect(apps.map((app) => app.name)).toEqual(["Chat"]);
    const next = f.controller.execute({ action: "list" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.reply(1, { windows: [{ windowId: "24", executablePath: "C:\\Chat.exe", title: "private" }] });
    expect(await next).toMatchObject({ ok: true, value: { windows: [{ applicationId: apps[0]!.id, title: "" }],
      applications: [{ id: apps[0]!.id, authorized: false }] } });
  });

  it("asks software permission before reading and checks it even when tool approval has already passed", async () => {
    const application = { id: "11111111-1111-4111-8111-111111111111", name: "Editor", executablePath: "C:\\Editor.exe", enabled: true };
    let allowed = false;
    const authorize = vi.fn(() => { allowed = true; return Promise.resolve(true); });
    const f = fixture({ describe: () => application, state: () => allowed ? "allowed" : "ask", authorize, grants: () => allowed ? [application] : [], clearSession: vi.fn() });
    f.set({ applications: [] }); await f.controller.start();
    const reading = f.controller.execute({ action: "observe", windowId: "123" }, new AbortController().signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1)); expect(authorize).toHaveBeenCalledOnce();
    expect(f.requests[0]?.expectedExecutablePath).toBe(application.executablePath);
    expect(f.requests[0]?.applications).toEqual(expect.arrayContaining([application])); f.reply(0, { elements: [] });
    expect(await reading).toMatchObject({ ok: true });
  });
  it("aborts software authorization on Escape/stop without dispatching the waiting operation", async () => {
    const application = { id: "11111111-1111-4111-8111-111111111111", name: "Editor", executablePath: "C:\\Editor.exe", enabled: true };
    const authorize = vi.fn((_application: unknown, signal: AbortSignal) => new Promise<boolean>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("授权已取消")), { once: true })));
    const clearSession = vi.fn();
    const f = fixture({ describe: () => application, state: () => "ask", authorize, grants: () => [], clearSession });
    f.set({ applications: [] }); await f.controller.start();
    const operation = f.controller.execute({ action: "observe", windowId: "123" }, new AbortController().signal);
    const rejected = expect(operation).rejects.toThrow("取消");
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce()); f.controller.stop(); await rejected;
    expect(clearSession).toHaveBeenCalled(); expect(f.requests).toHaveLength(0);
  });
  it("allows all-software mode to launch a known app even when its individual permanent grant is disabled", async () => {
    const application = { id: "11111111-1111-4111-8111-111111111111", name: "Editor", executablePath: "C:\\Editor.exe", enabled: false };
    const f = fixture(); f.set({ accessMode: "all", applications: [application] }); await f.controller.start();
    const launching = f.controller.execute({ action: "launch", applicationId: application.id }, new AbortController().signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.applications).toEqual(expect.arrayContaining([{ ...application, enabled: true }]));
    f.reply(0, { launched: true }); expect(await launching).toMatchObject({ ok: true });
  });
  it("resamples drag paths when smooth interpolation is enabled before sending to the driver", async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    await f.controller.start();
    const dragging = f.controller.execute({
      action: "drag",
      windowId: "123",
      button: "left",
      durationMs: 300,
      smooth: true,
      path: [{ x: 10, y: 20 }, { x: 80, y: 140 }, { x: 200, y: 30 }],
    }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const sent = f.requests[0]!.command as { action: string; path: Array<{ x: number; y: number }>; smooth?: boolean };
    expect(sent.action).toBe("drag");
    expect(sent.smooth).toBeUndefined();
    expect(sent.path.length).toBeGreaterThan(3);
    expect(sent.path[0]).toEqual({ x: 10, y: 20 });
    expect(sent.path.at(-1)).toEqual({ x: 200, y: 30 });
    f.reply(0, { dragged: true });
    expect(await dragging).toMatchObject({ ok: true });
  });
  it("gates screen annotations behind an active session, syncs two-stage ESC events, and clears on stop", async () => {
    let activeAnnotations: Array<{ type: "step"; number?: number; x: number; y: number; radius: number; arrowStyle: "tapered" | "line" }> = [];
    const annotateScreen = vi.fn<ScreenPresentationPort["annotateScreen"]>(({ annotations, removeIds }) => {
      const list = annotations ?? [];
      if (removeIds && list.length === 0) {
        activeAnnotations = [];
      } else {
        activeAnnotations = list.map((item, idx) => ({ type: "step" as const, x: 10, y: 10, radius: 14, arrowStyle: "tapered" as const, number: item.type === "step" ? (item.number ?? idx + 1) : idx + 1 }));
      }
      return Promise.resolve({
        visible: activeAnnotations.length > 0,
        count: activeAnnotations.length,
        displayIndex: 0,
        width: 1920,
        height: 1080,
        nextStepNumber: activeAnnotations.length + 1,
        assignedStepNumbers: activeAnnotations.map((item) => item.number ?? 1),
        items: activeAnnotations.map((item, idx) => ({
          id: `m${idx + 1}`,
          type: item.type,
          ...(item.number === undefined ? {} : { stepNumber: item.number }),
          color: "#E04E39",
        })),
        ...(removeIds ? { removedIds: [...removeIds] } : {}),
      });
    });
    const presentation: ScreenPresentationPort = {
      listDisplays: vi.fn(() => [{ displayIndex: 0, displayId: "1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }]),
      captureScreen: vi.fn<ScreenPresentationPort["captureScreen"]>(() => Promise.resolve({ data: "c2NyZWVu", width: 1920, height: 1080, displayIndex: 0, displayId: "1", scaleFactor: 1 })),
      annotateScreen,
      clearAnnotations: vi.fn(() => {
        const cleared = activeAnnotations.length;
        activeAnnotations = [];
        return { cleared, visible: false };
      }),
      getAnnotationState: vi.fn(() => ({
        visible: activeAnnotations.length > 0,
        count: activeAnnotations.length,
        displayIndex: activeAnnotations.length > 0 ? 0 : null,
      })),
    };

    const f = fixture(null, presentation);
    const owner = new AbortController().signal;
    const other = new AbortController().signal;

    for (const command of [
      { action: "displays" as const },
      { action: "capture_screen" as const, displayIndex: 0, includeAnnotations: false },
      { action: "annotate_screen" as const, displayIndex: 0, mode: "replace" as const, annotations: [{ type: "step" as const, x: 10, y: 20, radius: 16, arrowStyle: "tapered" as const }], showHint: true },
      { action: "clear_annotations" as const },
    ]) {
      expect(await f.controller.execute(command, owner)).toEqual({ ok: false, code: "COMPUTER_START_REQUIRED" });
    }
    expect(annotateScreen).not.toHaveBeenCalled();

    await f.controller.execute({ action: "start" }, owner);

    const annotating = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 10, y: 20 }],
    }), owner);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.command).toEqual({ action: "set_annotations", count: 1 });
    f.reply(0, { count: 1 });
    expect(await annotating).toMatchObject({ ok: true, value: { visible: true, count: 1, nextStepNumber: 2 } });
    expect(f.controller.getStatus()).toMatchObject({ running: true, annotations: { visible: true, count: 1 } });

    expect(await f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 30, y: 40 }],
    }), other)).toEqual({ ok: false, code: "COMPUTER_CONTROL_BUSY" });

    // First physical ESC in driver clears annotations while keeping control active.
    f.sendEvent({ event: "annotations_cleared", reason: "escape" });
    await vi.waitFor(() => expect(f.controller.getStatus().annotations).toEqual({ visible: false, count: 0, displayIndex: null }));
    expect(f.controller.getStatus().running).toBe(true);

    // Stopping desktop control clears any active annotations too.
    const annotatingAgain = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 50, y: 60 }],
    }), owner);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.reply(1, { count: 1 });
    await annotatingAgain;
    expect(f.controller.getStatus().annotations?.count).toBe(1);

    // Deleting remaining annotations via mode: "update" syncs count: 0 and releases owner.
    const removing = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      mode: "update",
      removeIds: ["m1"],
    }), owner);
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    expect(f.requests[2]?.command).toEqual({ action: "set_annotations", count: 0 });
    f.reply(2, { count: 0 });
    expect(await removing).toMatchObject({ ok: true, value: { visible: false, count: 0, removedIds: ["m1"], items: [] } });

    // Re-draw so stop still verifies cleanup of active annotations.
    const beforeStop = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 80, y: 90 }],
    }), owner);
    await vi.waitFor(() => expect(f.requests).toHaveLength(4));
    f.reply(3, { count: 1 });
    await beforeStop;
    expect(f.controller.getStatus().annotations?.count).toBe(1);

    await f.controller.execute({ action: "stop" }, owner);
    expect(f.controller.getStatus()).toMatchObject({ running: false, annotations: { visible: false, count: 0 } });
    expect(await f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "step", x: 50, y: 60 }],
    }), owner)).toEqual({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
  });

  it("releases only the selected window run and prevents future input on its signal", async () => {
    const f = fixture();
    const first = new AbortController().signal;
    const other = new AbortController().signal;
    await f.controller.execute({ action: "start" }, first, { conversationId: "first" });
    await f.controller.execute({ action: "start" }, other, { conversationId: "other" });
    const releasing = f.controller.stopWindowRun(first);
    await vi.waitFor(() => expect(f.controller.windowParticipant(first)).toBeUndefined());
    for (const index of f.requests.keys()) f.reply(index, {});
    await releasing;
    expect(f.controller.windowParticipant(other)?.conversationId).toBe("other");
    expect(f.controller.getStatus().running).toBe(true);
    expect(await f.controller.execute({ action: "start" }, first)).toEqual({ ok: false, code: "COMPUTER_CONTROL_STOPPED" });
  });

  it("keeps a manually connected display across tool stop and abort until user disconnects", async () => {
    const f = fixture();
    f.set({ workspaceMode: "virtual_display" });
    const connecting = f.controller.start();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const bounds = { x: 3072, y: 1069, width: 1920, height: 1080 };
    f.reply(0, { virtualDisplay: { active: true, source: "virtual_driver", driverIndex: 0, bounds,
      workArea: bounds, relocatedWindowCount: 0 } });
    await connecting;
    const context = { conversationId: "11111111-1111-4111-8111-111111111111" };
    const first = new AbortController();
    await f.controller.execute({ action: "start" }, first.signal, context);
    const pending = f.controller.execute({ action: "list" }, first.signal, context);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.reply(1, { windows: [1353, 3180].map((x, i) => ({
      windowId: String(i + 1), title: "文档", executablePath: "C:\\Editor.exe",
      bounds: { x, y: 1210, width: 480, height: 380 }, state: "normal",
    })) });
    expect(await pending).toMatchObject({ ok: true, value: { windows: [
      { isOnAiDisplay: false }, { isOnAiDisplay: true },
    ] } });
    await f.controller.execute({ action: "stop" }, first.signal, context);
    expect(f.controller.getStatus()).toMatchObject({ running: true, virtualDisplay: { active: true } });
    expect(await f.controller.getDisplayFrame({ full: false, conversationIds: [context.conversationId] }))
      .toBeNull();
    const next = new AbortController();
    await f.controller.execute({ action: "start" }, next.signal, context);
    next.abort();
    expect(f.controller.getStatus().virtualDisplay?.active).toBe(true);
    expect(f.requests.map((r) => r.command)).toMatchObject([{ action: "configure_session" }, { action: "list" }]);
    f.controller.stop();
    expect(f.controller.getStatus().virtualDisplay?.active).toBe(false);
  });

  it.each(["abort", "stop-window"] as const)("drains a late list reply after %s without detaching a virtual display", async action => {
    const f = fixture();
    f.set({ workspaceMode: "virtual_display" });
    const connecting = f.controller.start();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const bounds = { x: 1800, y: 0, width: 1920, height: 1080 };
    f.reply(0, { virtualDisplay: { active: true, source: "virtual_driver", driverIndex: 0, bounds, workArea: bounds, relocatedWindowCount: 0 } });
    await connecting;
    const run = new AbortController();
    const operation = f.controller.execute({ action: "list" }, run.signal);
    const result = operation.catch((error: unknown) => error);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    if (action === "abort") run.abort();
    else await f.controller.stopWindowRun(run.signal);
    expect(await result).toMatchObject({ code: action === "abort" ? "PROCESS_CANCELLED" : "COMPUTER_CONTROL_STOPPED" });
    f.reply(1);
    const previous = f.config();
    f.set({ showAiCursor: false, autoReturnWindowsOnStop: false });
    const update = f.controller.applyConfiguration(previous, f.config());
    await vi.waitFor(() => expect(f.requests[2]?.command).toMatchObject({
      action: "update_display_options", showAiCursor: false, autoReturnWindowsOnStop: false,
    }));
    f.reply(2, { ok: true });
    await update;
    const next = new AbortController();
    await f.controller.execute({ action: "start" }, next.signal);
    f.controller.releaseRun(next.signal);
    expect(f.controller.getStatus().virtualDisplay?.active).toBe(true);
    expect(native.spawn).toHaveBeenCalledOnce();
    const prior = f.config();
    f.set(action === "abort" ? { workspaceMode: "shared" } : { enabled: false });
    await f.controller.applyConfiguration(prior, f.config());
    expect(f.controller.getStatus().running).toBe(false);
  });

  it("forwards ai_cursor telemetry, configures virtual display mode, routes capture_screen, and handles returnWindows/missing driver", async () => {
    const displays = [
      { displayIndex: 0, displayId: "1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 },
      { displayIndex: 1, displayId: "2", primary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
    ];
    const captureScreen = vi.fn<ScreenPresentationPort["captureScreen"]>(({ displayIndex }) =>
      Promise.resolve({ data: "c2NyZWVu", width: 1920, height: 1080, displayIndex: displayIndex ?? 0, displayId: "2", scaleFactor: 1 }));
    const presentation: ScreenPresentationPort = {
      listDisplays: vi.fn(() => displays),
      captureScreen,
      annotateScreen: vi.fn(),
      clearAnnotations: vi.fn(() => ({ cleared: 0, visible: false })),
      getAnnotationState: vi.fn(() => ({ visible: false, count: 0, displayIndex: null })),
    };
    const showPreview = vi.fn<VirtualDisplayPreviewPort["show"]>(() => Promise.resolve());
    const updatePreviewState = vi.fn<VirtualDisplayPreviewPort["updateState"]>();
    const pushCursor = vi.fn<VirtualDisplayPreviewPort["pushCursor"]>();
    const hidePreview = vi.fn<VirtualDisplayPreviewPort["hide"]>();
    const preview: VirtualDisplayPreviewPort = {
      isOpen: vi.fn(() => false),
      show: showPreview,
      updateState: updatePreviewState,
      pushCursor,
      hide: hidePreview,
      dispose: vi.fn(),
    };

    const f = fixture(null, presentation, preview);
    f.set({ workspaceMode: "virtual_display", virtualDisplayResolution: "1920x1080", showAiCursor: true });
    const owner = new AbortController().signal;

    const starting = f.controller.start();
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.command).toEqual({
      action: "configure_session",
      workspaceMode: "virtual_display",
      virtualDisplayResolution: "1920x1080",
      autoReturnWindowsOnStop: true,
      showAiCursor: true,
    });
    f.reply(0, {
      showAiCursor: true,
      virtualDisplay: {
        active: true,
        source: "virtual_driver",
        deviceName: "\\\\.\\DISPLAY2",
        driverIndex: 0,
        bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
        workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
        relocatedWindowCount: 1,
      },
    });
    const started = await starting;
    expect(started.virtualDisplay).toMatchObject({
      active: true,
      source: "virtual_driver",
      displayIndex: 1,
      displayId: "2",
      width: 1920,
      height: 1080,
      previewOpen: false,
      backendId: "parsec_vdd",
      backendLabel: "Parsec 虚拟副屏",
    });
    expect(started.activeCursors).toEqual([]);
    expect(showPreview).not.toHaveBeenCalled();
    expect((await f.controller.openPreview()).virtualDisplay?.previewOpen).toBe(false);
    expect(showPreview).not.toHaveBeenCalled();

    f.sendEvent({ event: "ai_cursor", screenX: 2100, screenY: 320, label: '点击 "7"', pulse: true, visible: true });
    await vi.waitFor(() => expect(pushCursor).toHaveBeenCalledWith({
      screenX: 2100,
      screenY: 320,
      label: '点击 "7"',
      pulse: true,
      visible: true,
    }));

    const cap = await f.controller.execute(computerUseArgumentsSchema.parse({ action: "capture_screen" }), owner);
    expect(cap.ok).toBe(true);
    expect(captureScreen).toHaveBeenCalledWith({ displayIndex: 1, includeAnnotations: false }, owner);

    const fresh = f.controller.readStatus();
    await vi.waitFor(() => expect(f.requests[1]?.command).toEqual({ action: "display_window_count" }));
    f.reply(1, { relocatedWindowCount: 0 });
    expect((await fresh).virtualDisplay?.relocatedWindowCount).toBe(0);
    await f.controller.readStatus();
    expect(f.requests).toHaveLength(2);
    const returning = f.controller.returnWindows();
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    expect(f.requests[2]?.command).toEqual({ action: "return_windows" });
    f.reply(2, { restoredCount: 1, relocatedWindowCount: 0 });
    const afterReturn = await returning;
    expect(afterReturn.virtualDisplay?.relocatedWindowCount).toBe(0);

    expect(showPreview).not.toHaveBeenCalled();

    f.controller.stop();
    expect(hidePreview).toHaveBeenCalledOnce();

    // Missing driver aborts startup cleanly with guidance instead of hanging.
    const f2 = fixture(null, presentation, preview);
    f2.set({ workspaceMode: "virtual_display" });
    const failing = f2.controller.start();
    await vi.waitFor(() => expect(f2.requests).toHaveLength(1));
    f2.failOperation(0, "VIRTUAL_DISPLAY_DRIVER_MISSING");
    await expect(failing).rejects.toThrow("Parsec 虚拟屏驱动");
    expect(f2.controller.getStatus().running).toBe(false);
  });

  it("synchronizes annotate_screen cursor path animation with overlay drawing, strips cursorTrace, and cancels cleanly on ESC", async () => {
    let activeCount = 0;
    const keyframes = [
      { tMs: 20, x: 100, y: 120, drawing: true, pulse: true, label: "绘制箭头", strokeColor: "#2563EB" },
      { tMs: 120, x: 300, y: 240, drawing: false, pulse: true, label: "标注完成", strokeColor: null },
    ];
    const startAnnotationAnimation = vi.fn();
    const annotateScreen = vi.fn<ScreenPresentationPort["annotateScreen"]>(() => {
      activeCount = 1;
      return Promise.resolve({
        visible: true,
        count: 1,
        displayIndex: 0,
        width: 1920,
        height: 1080,
        nextStepNumber: 2,
        assignedStepNumbers: [1],
        cursorTrace: { leadInMs: 20, totalDurationMs: 120, keyframes },
      });
    });
    const presentation: ScreenPresentationPort = {
      listDisplays: vi.fn(() => [{ displayIndex: 0, displayId: "1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }]),
      captureScreen: vi.fn(),
      annotateScreen,
      startAnnotationAnimation,
      clearAnnotations: vi.fn(() => {
        const cleared = activeCount;
        activeCount = 0;
        return { cleared, visible: false };
      }),
      getAnnotationState: vi.fn(() => ({ visible: activeCount > 0, count: activeCount, displayIndex: activeCount > 0 ? 0 : null })),
    };

    const f = fixture(null, presentation);
    const owner = new AbortController().signal;
    const ctx = { conversationId: "77777777-7777-4777-8777-777777777777" };
    await f.controller.execute({ action: "start" }, owner, ctx);

    const drawRun = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      cursorId: "pen-1",
      annotations: [{ type: "arrow", fromX: 100, fromY: 120, toX: 300, toY: 240, color: "cobalt" }],
    }), owner, ctx);

    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect(f.requests[0]?.command).toEqual({ action: "set_annotations", count: 1 });
    f.reply(0, { count: 1 });

    await vi.waitFor(() => expect(startAnnotationAnimation).toHaveBeenCalledOnce());
    const pathOp = f.cursorOps.find((op) => (op.command as { action: string }).action === "animate_cursor_path");
    expect(pathOp?.cursor?.cursorId).toBe("conv:77777777-7777-4777-8777-777777777777:slot:pen-1");
    expect(pathOp?.command).toEqual({ action: "animate_cursor_path", keyframes });

    const completed = await drawRun;
    expect(completed).toMatchObject({ ok: true, value: { visible: true, count: 1 } });
    expect((completed as { ok: true; value: Record<string, unknown> }).value.cursorTrace).toBeUndefined();

    // Long animation aborts cleanly mid-draw when physical ESC triggers annotations_cleared.
    annotateScreen.mockImplementationOnce(() => {
      activeCount = 1;
      return Promise.resolve({
        visible: true,
        count: 1,
        displayIndex: 0,
        width: 1920,
        height: 1080,
        nextStepNumber: 2,
        assignedStepNumbers: [1],
        cursorTrace: { leadInMs: 20, totalDurationMs: 5000, keyframes },
      });
    });
    const slowDraw = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "annotate_screen",
      annotations: [{ type: "circle", cx: 400, cy: 400, r: 60, color: "rgb(16, 185, 129)" }],
    }), owner, ctx);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.reply(1, { count: 1 });
    await vi.waitFor(() => expect(startAnnotationAnimation).toHaveBeenCalledTimes(2));
    f.sendEvent({ event: "annotations_cleared", reason: "escape" });

    const cancelledResult = await slowDraw;
    expect(cancelledResult).toMatchObject({ ok: true, value: { visible: false, count: 0 } });
  });

  it("preserves negative/out-of-window smoothed drag waypoints and filters list geometry by authorization", async () => {
    const displays = [
      { displayIndex: 0, displayId: "1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 },
    ];
    const presentation: ScreenPresentationPort = {
      listDisplays: vi.fn(() => displays),
      captureScreen: vi.fn(),
      annotateScreen: vi.fn(),
      clearAnnotations: vi.fn(() => ({ cleared: 0, visible: false })),
      getAnnotationState: vi.fn(() => ({ visible: false, count: 0, displayIndex: null })),
    };
    const f = fixture(null, presentation);
    const signal = new AbortController().signal;
    await f.controller.start();

    const smoothDrag = f.controller.execute(computerUseArgumentsSchema.parse({
      action: "drag",
      windowId: "123",
      smooth: true,
      screenshotAfter: true,
      durationMs: 400,
      path: [{ x: 100, y: 20 }, { x: 100, y: -40 }, { x: -30, y: -120 }],
    }), signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const sent = f.requests[0]!.command as {
      action: string;
      screenshotAfter?: boolean;
      path: Array<{ x: number; y: number }>;
    };
    expect(sent.action).toBe("drag");
    expect(sent.screenshotAfter).toBe(true);
    expect(sent.path[0]).toEqual({ x: 100, y: 20 });
    expect(sent.path.some((pt) => pt.y < 0)).toBe(true);
    expect(sent.path.some((pt) => pt.x < 0)).toBe(true);
    expect(sent.path.at(-1)).toEqual({ x: -30, y: -120 });
    f.reply(0, { performed: true });
    expect(await smoothDrag).toMatchObject({ ok: true });

    const listing = f.controller.execute({ action: "list" }, signal);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.reply(1, {
      windows: [
        {
          windowId: "100",
          title: "Authorized Editor",
          executablePath: "C:\\Editor.exe",
          bounds: { x: 50, y: 60, width: 800, height: 600 },
          state: "normal",
          isForeground: true,
        },
        {
          windowId: "200",
          title: "Secret App",
          executablePath: "C:\\Other\\Secret.exe",
          bounds: { x: 10, y: 10, width: 300, height: 200 },
          state: "maximized",
          isForeground: false,
        },
      ],
    });
    const listResult = await listing;
    expect(listResult.ok).toBe(true);
    if (!listResult.ok) throw new Error(listResult.code);
    expect(listResult.value).toMatchObject({
      displays,
      windows: [
        {
          windowId: "100",
          title: "Authorized Editor",
          authorized: true,
          bounds: { x: 50, y: 60, width: 800, height: 600 },
          state: "normal",
          isForeground: true,
        },
        {
          windowId: "200",
          title: "",
          authorized: false,
        },
      ],
    });
    const unauthWin = (listResult.value.windows as Array<Record<string, unknown>>)[1]!;
    expect(unauthWin).not.toHaveProperty("bounds");
    expect(unauthWin).not.toHaveProperty("state");
    expect(unauthWin).not.toHaveProperty("isForeground");
  });
});
