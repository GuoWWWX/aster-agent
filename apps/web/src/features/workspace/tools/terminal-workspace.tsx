import { useEffect, useRef, useState, type ReactElement } from "react";
import { MenuItem, MenuSeparator, PointMenu, showMessage } from "@agent/ui";
import { Copy, Quote } from "lucide-react";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "./terminal-workspace.css";
import { queueTerminalFontSizeSave } from "./terminal-font-zoom.js";
import { highlightPlainTerminalOutput } from "./terminal-semantic-highlighter.js";
import { resolveTerminalViewTheme } from "./terminal-theme.js";

import type { TerminalSession, TerminalSessionEvent } from "@agent/protocol";

import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";
import { type AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";

export function shouldHandleTerminalKeyEvent(
  event: Pick<KeyboardEvent, "key" | "repeat" | "type">,
): boolean {
  return !(event.type === "keydown" && event.key === "Enter" && event.repeat);
}

export function TerminalWorkspace({
  active,
  agentClient,
  projectId,
  session,
  onError,
  onSessionOpened,
}: {
  active: boolean;
  agentClient: AgentClient;
  projectId: string;
  session: TerminalSession | null;
  onError: (message: string) => void;
  onSessionOpened: (session: TerminalSession) => void;
}): ReactElement {
  const terminalConfiguration = useWorkbenchUiStore((state) => state.terminalConfiguration);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const onErrorRef = useRef(onError);
  const onSessionOpenedRef = useRef(onSessionOpened);
  const sessionRef = useRef(session);
  const openSessionRef = useRef<(() => void) | null>(null);
  const resizeRef = useRef<(() => void) | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const terminalConfigurationRef = useRef(terminalConfiguration);
  const [selectionMenu, setSelectionMenu] = useState<{ text: string; x: number; y: number } | null>(null);
  const { fontFamily, fontSize, lineHeight, ctrlWheelZoom, colorTheme, colorOverrides, smartHighlight } = terminalConfiguration;
  const resolvedSurfaceTheme = resolveTerminalViewTheme(
    { colorTheme, colorOverrides, smartHighlight },
    { background: "", foreground: "" },
  );

  useEffect(() => {
    activeRef.current = active;
    onErrorRef.current = onError;
    onSessionOpenedRef.current = onSessionOpened;
  }, [active, onError, onSessionOpened]);

  useEffect(() => {
    const previous = sessionRef.current;
    sessionRef.current = session;
    if (session === null && previous !== null) {
      const terminal = terminalRef.current;
      terminal?.clear();
      terminal?.writeln("\x1b[90m终端会话已过期，将在重新打开时启动。\x1b[0m");
    }
    if (session === null && activeRef.current) openSessionRef.current?.();
  }, [session]);

  useEffect(() => {
    terminalConfigurationRef.current = {
      ...terminalConfigurationRef.current,
      fontFamily,
      fontSize,
      lineHeight,
      ctrlWheelZoom,
      colorTheme,
      colorOverrides,
      smartHighlight,
    };
    const terminal = terminalRef.current;
    if (terminal === null) return;
    const container = containerRef.current;
    const colors = container === null ? null : getComputedStyle(container);
    const resolvedTheme = resolveTerminalViewTheme(
      { colorTheme, colorOverrides, smartHighlight },
      {
        background: colors?.getPropertyValue("--app-text-selection").trim() ?? "",
        foreground: colors?.getPropertyValue("--app-text-selection-foreground").trim() ?? "",
      },
    );
    terminal.options.theme = resolvedTheme.xtermTheme;
    terminal.options.fontFamily = fontFamily;
    terminal.options.fontSize = fontSize;
    terminal.options.lineHeight = lineHeight;
    terminal.refresh(0, Math.max(0, terminal.rows - 1));
    resizeRef.current?.();
  }, [
    fontFamily,
    fontSize,
    lineHeight,
    ctrlWheelZoom,
    colorTheme,
    colorOverrides,
    smartHighlight,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    const configuration = terminalConfigurationRef.current;
    const colors = getComputedStyle(container);
    const initialTheme = resolveTerminalViewTheme(configuration, {
      background: colors.getPropertyValue("--app-text-selection").trim(),
      foreground: colors.getPropertyValue("--app-text-selection-foreground").trim(),
    });
    const terminal = new Terminal({
      allowProposedApi: false,
      convertEol: false,
      cols: sessionRef.current?.initialSize?.columns ?? 80,
      rows: sessionRef.current?.initialSize?.rows ?? 24,
      ...(sessionRef.current?.windowsPty === undefined ? {} : { windowsPty: sessionRef.current.windowsPty }),
      cursorBlink: true,
      fontFamily: configuration.fontFamily,
      fontSize: configuration.fontSize,
      lineHeight: configuration.lineHeight,
      scrollback: 5_000,
      overviewRuler: { width: 10 },
      theme: initialTheme.xtermTheme,
    });
    terminal.attachCustomKeyEventHandler(shouldHandleTerminalKeyEvent);
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);
    terminalRef.current = terminal;
    let wheelDelta = 0;
    const zoomFont = (event: WheelEvent): void => {
      const current = useWorkbenchUiStore.getState().terminalConfiguration;
      if (!activeRef.current || !current.ctrlWheelZoom || !event.ctrlKey || event.altKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      // Reset accumulator on direction reversal; accumulate sub-notch trackpad pinch deltas.
      if (wheelDelta !== 0 && Math.sign(wheelDelta) !== Math.sign(event.deltaY)) wheelDelta = 0;
      const stepDelta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaMode === 2 ? event.deltaY * 120 : event.deltaY;
      const threshold = 40;
      let direction: number;
      if (Math.abs(stepDelta) >= threshold) {
        wheelDelta = 0;
        direction = stepDelta < 0 ? 1 : -1;
      } else {
        wheelDelta += stepDelta;
        if (Math.abs(wheelDelta) < threshold) return;
        direction = wheelDelta < 0 ? 1 : -1;
        wheelDelta = 0;
      }
      const nextSize = Math.min(28, Math.max(10, current.fontSize + direction));
      if (nextSize === current.fontSize) return;
      // The shared configuration effect updates xterm options, refreshes and schedules fit once.
      useWorkbenchUiStore.getState().setTerminalConfiguration({ ...current, fontSize: nextSize });
      queueTerminalFontSizeSave(agentClient, (error) => onErrorRef.current(error));
    };
    container.addEventListener("wheel", zoomFont, { passive: false, capture: true });
    let webglAddon: WebglAddon | null = null;
    try {
      webglAddon = new WebglAddon();
      terminal.loadAddon(webglAddon);
      webglAddon.onContextLoss(() => {
        // xterm falls back to its built-in renderer when the GPU context disappears.
        webglAddon?.dispose();
        webglAddon = null;
      });
    } catch {
      webglAddon?.dispose();
      webglAddon = null;
    }
    let replaying = true;
    let outputCursor = 0;
    const replayEvents: TerminalSessionEvent[] = [];
    const pendingOutput: string[] = [];
    let outputFrame: number | null = null;
    const flushOutput = (): void => {
      outputFrame = null;
      const output = pendingOutput.join("");
      pendingOutput.length = 0;
      if (output.length === 0) return;
      if (terminal.buffer.active.type === "alternate") {
        terminal.write(output);
        return;
      }
      const currentTheme = resolveTerminalViewTheme(terminalConfigurationRef.current, {
        background: "",
        foreground: "",
      });
      terminal.write(
        highlightPlainTerminalOutput(output, currentTheme.highlightPalette, { isLiveChunk: !replaying }),
      );
    };
    const queueOutput = (data: string): void => {
      pendingOutput.push(data);
      if (outputFrame !== null) return;
      outputFrame = window.requestAnimationFrame(flushOutput);
    };
    const appendOutput = (data: string, nextCursor: number): void => {
      if (nextCursor <= outputCursor) return;
      const startCursor = nextCursor - data.length;
      queueOutput(data.slice(Math.max(0, outputCursor - startCursor)));
      outputCursor = nextCursor;
    };
    const applyEvent = (event: TerminalSessionEvent): void => {
      if (event.type === "data") appendOutput(event.data, event.nextCursor);
      else {
        if (outputFrame !== null) {
          window.cancelAnimationFrame(outputFrame);
          flushOutput();
        }
        terminal.writeln(`\r\n\x1b[90m进程已退出（${event.exitCode ?? "未知"}）\x1b[0m`);
      }
    };
    const disposeEvent = agentClient.onTerminalSessionEvent((event) => {
      if (event.sessionId !== sessionRef.current?.sessionId) return;
      if (replaying) replayEvents.push(event);
      else applyEvent(event);
    });
    const replayExistingOutput = async (): Promise<void> => {
      const current = sessionRef.current;
      if (current === null) return;
      replaying = true;
      outputCursor = 0;
      terminal.reset();
      if (current.windowsPty !== undefined) terminal.options.windowsPty = current.windowsPty;
      if (current.initialSize !== undefined) {
        terminal.resize(current.initialSize.columns, current.initialSize.rows);
      }
      try {
        // Replay full persisted/buffered history before fitting so ConPTY cursor/erase
        // commands use the dimensions they were produced for.
        for (let page = 0; page < 32; page += 1) {
          const output = await agentClient.readTerminalSessionOutput({
            afterCursor: outputCursor,
            maxChars: 65_536,
            sessionId: current.sessionId,
          });
          if (disposed || current.sessionId !== sessionRef.current?.sessionId) return;
          const previousCursor = outputCursor;
          appendOutput(output.data, output.nextCursor);
          if (!output.truncated || output.nextCursor <= previousCursor) break;
        }
      } catch (reason) {
        if (!disposed) onErrorRef.current(reason instanceof Error ? reason.message : "终端输出加载失败。");
      } finally {
        if (!disposed && current.sessionId === sessionRef.current?.sessionId) {
          replaying = false;
          for (const event of replayEvents.splice(0)) applyEvent(event);
          if (outputFrame !== null) window.cancelAnimationFrame(outputFrame);
          flushOutput();
          // xterm.write parses asynchronously; resizing before it drains corrupts replays.
          terminal.write("", () => { if (!disposed) resizeRef.current?.(); });
        }
      }
    };
    const inputDisposable = terminal.onData((data) => {
      const current = sessionRef.current;
      if (current !== null) {
        void agentClient.writeTerminalSession({ data, sessionId: current.sessionId }).catch((reason: unknown) => {
          onErrorRef.current(reason instanceof Error ? reason.message : "终端输入失败。");
        });
      }
    });
    let disposed = false;
    let opening = false;
    let resizeTimer: number | null = null;
    let terminalSize: { columns: number; rows: number } | null = null;
    const open = async (): Promise<void> => {
      if (disposed || opening || sessionRef.current !== null) return;
      opening = true;
      try {
        fitAddon.fit();
        const initialSize = {
          columns: Math.max(2, terminal.cols),
          rows: Math.max(1, terminal.rows),
        };
        terminalSize = initialSize;
        const opened = await agentClient.openTerminalSession({
          columns: initialSize.columns,
          projectId,
          rows: initialSize.rows,
        });
        if (disposed) {
          await agentClient.closeTerminalSession({ sessionId: opened.sessionId });
          return;
        }
        sessionRef.current = opened;
        onSessionOpenedRef.current(opened);
        await replayExistingOutput();
        terminal.focus();
      } catch (reason) {
        onErrorRef.current(reason instanceof Error ? reason.message : "终端启动失败。");
      } finally {
        opening = false;
      }
    };
    openSessionRef.current = () => {
      if (activeRef.current && sessionRef.current === null) void open();
    };
    let pendingResize = false;
    const runFit = (): void => {
      if (disposed || replaying || !activeRef.current) return;
      try {
        fitAddon.fit();
      } catch {
        return;
      }
      const nextSize = {
        columns: Math.max(2, terminal.cols),
        rows: Math.max(1, terminal.rows),
      };
      if (terminalSize?.columns === nextSize.columns && terminalSize.rows === nextSize.rows) return;
      terminalSize = nextSize;
      const current = sessionRef.current;
      if (current !== null) {
        void agentClient.resizeTerminalSession({
          ...nextSize,
          sessionId: current.sessionId,
        }).catch(() => undefined);
      }
    };
    const resize = (): void => {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (isWorkbenchPanelResizing()) {
        pendingResize = true;
        return;
      }
      pendingResize = false;
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        runFit();
      }, 120);
    };
    resizeRef.current = resize;
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingResize) return;
      pendingResize = false;
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      runFit();
    });
    openSessionRef.current();
    if (sessionRef.current !== null) void replayExistingOutput();

    return () => {
      disposed = true;
      observer.disconnect();
      container.removeEventListener("wheel", zoomFont, { capture: true });
      unsubscribeResizeEnd();
      if (outputFrame !== null) window.cancelAnimationFrame(outputFrame);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      replayEvents.length = 0;
      pendingOutput.length = 0;
      inputDisposable.dispose();
      disposeEvent();
      openSessionRef.current = null;
      resizeRef.current = null;
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [agentClient, projectId]);

  useEffect(() => {
    if (active) {
      openSessionRef.current?.();
      resizeRef.current?.();
    }
  }, [active]);

  return (
    <div
      className="aster-terminal-surface h-full min-h-0 w-full p-2"
      style={{ background: resolvedSurfaceTheme.background }}
      aria-label="项目终端"
      onContextMenu={(event) => {
        const terminal = terminalRef.current;
        const selected = terminal?.hasSelection() ? terminal.getSelection().trim() : "";
        if (selected.length === 0) return;
        event.preventDefault();
        setSelectionMenu({ text: selected, x: event.clientX, y: event.clientY });
      }}
    >
      <div className="h-full min-h-0 w-full" ref={containerRef} />
      <PointMenu
        aria-label="终端选中文本操作"
        className="app-context-menu"
        point={selectionMenu}
        onDismiss={() => setSelectionMenu(null)}
      >
        {(menu) => (
          <>
            <MenuItem
              onClick={() => {
                setSelectionMenu(null);
                void agentClient.writeClipboardText(menu.text).then(
                  () => showMessage({ id: "selection-copy", title: "已复制到剪贴板", type: "success" }),
                  () => showMessage({ id: "selection-copy", title: "无法复制到剪贴板", type: "error" }),
                );
              }}
            >
              <Copy aria-hidden="true" size={15} />
              <span>复制</span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                setSelectionMenu(null);
                terminalRef.current?.clearSelection();
                useWorkbenchUiStore.getState().quoteTextToComposer({
                  sourceKind: "terminal",
                  sourceLabel: "项目终端",
                  text: menu.text,
                });
              }}
            >
              <Quote aria-hidden="true" size={15} />
              <span>引用到对话</span>
            </MenuItem>
          </>
        )}
      </PointMenu>
    </div>
  );
}
