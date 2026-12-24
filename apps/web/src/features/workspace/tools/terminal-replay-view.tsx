import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import { MenuItem, MenuSeparator, PointMenu, showMessage } from "@agent/ui";
import { Copy, Quote } from "lucide-react";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "./terminal-workspace.css";
import type { AgentClient } from "@agent/client";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { queueTerminalFontSizeSave } from "./terminal-font-zoom.js";
import { highlightPlainTerminalOutput } from "./terminal-semantic-highlighter.js";
import { resolveTerminalViewTheme } from "./terminal-theme.js";

/** Read-only xterm.js replay preserving raw ANSI colors and Starship/pwsh styling. */
export function TerminalReplayView({
  active,
  agentClient,
  rawData,
  sourceLabel,
  onError,
  onReconnect,
}: {
  active: boolean;
  agentClient: AgentClient;
  rawData: string;
  sourceLabel: string;
  onError?: ((message: string) => void) | undefined;
  onReconnect?: (() => void) | undefined;
}): ReactElement {
  const terminalConfiguration = useWorkbenchUiStore((state) => state.terminalConfiguration);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const activeRef = useRef(active);
  const onErrorRef = useRef(onError);
  const [selectionMenu, setSelectionMenu] = useState<{ text: string; x: number; y: number } | null>(null);
  const { fontFamily, fontSize, lineHeight, colorTheme, colorOverrides, smartHighlight } = terminalConfiguration;
  const resolvedSurfaceTheme = resolveTerminalViewTheme(
    { colorTheme, colorOverrides, smartHighlight },
    { background: "", foreground: "" },
  );

  useEffect(() => {
    activeRef.current = active;
    onErrorRef.current = onError;
  }, [active, onError]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    const config = useWorkbenchUiStore.getState().terminalConfiguration;
    const colors = getComputedStyle(container);
    const initialTheme = resolveTerminalViewTheme(config, {
      background: colors.getPropertyValue("--app-text-selection").trim(),
      foreground: colors.getPropertyValue("--app-text-selection-foreground").trim(),
    });
    const terminal = new Terminal({
      allowProposedApi: false,
      convertEol: false,
      disableStdin: true,
      cursorBlink: false,
      cursorInactiveStyle: "none",
      fontFamily: config.fontFamily,
      fontSize: config.fontSize,
      lineHeight: config.lineHeight,
      scrollback: 20_000,
      overviewRuler: { width: 10 },
      theme: {
        ...initialTheme.xtermTheme,
        cursor: initialTheme.background,
      },
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);
    terminalRef.current = terminal;

    let webglAddon: WebglAddon | null = null;
    try {
      webglAddon = new WebglAddon();
      terminal.loadAddon(webglAddon);
      webglAddon.onContextLoss(() => {
        webglAddon?.dispose();
        webglAddon = null;
      });
    } catch {
      webglAddon?.dispose();
      webglAddon = null;
    }

    let wheelDelta = 0;
    const zoomFont = (event: WheelEvent): void => {
      const current = useWorkbenchUiStore.getState().terminalConfiguration;
      if (!activeRef.current || !current.ctrlWheelZoom || !event.ctrlKey || event.altKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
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
      useWorkbenchUiStore.getState().setTerminalConfiguration({ ...current, fontSize: nextSize });
      queueTerminalFontSizeSave(agentClient, (error) => onErrorRef.current?.(error));
    };
    container.addEventListener("wheel", zoomFont, { passive: false, capture: true });

    let pendingResize = false;
    const runFit = (): void => {
      if (!activeRef.current || container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fitAddon.fit();
      } catch {
        // Ignore transient zero-sized container measurements.
      }
    };
    const scheduleFit = (): void => {
      if (isWorkbenchPanelResizing()) {
        pendingResize = true;
        return;
      }
      runFit();
    };
    fitRef.current = scheduleFit;
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(container);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingResize) return;
      pendingResize = false;
      runFit();
    });
    runFit();

    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
      container.removeEventListener("wheel", zoomFont, { capture: true });
      fitRef.current = null;
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [agentClient]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal === null) return;
    const container = containerRef.current;
    const colors = container === null ? null : getComputedStyle(container);
    const nextTheme = resolveTerminalViewTheme(
      { colorTheme, colorOverrides, smartHighlight },
      {
        background: colors?.getPropertyValue("--app-text-selection").trim() ?? "",
        foreground: colors?.getPropertyValue("--app-text-selection-foreground").trim() ?? "",
      },
    );
    terminal.options.theme = {
      ...nextTheme.xtermTheme,
      cursor: nextTheme.background,
    };
    terminal.options.fontFamily = fontFamily;
    terminal.options.fontSize = fontSize;
    terminal.options.lineHeight = lineHeight;
    terminal.refresh(0, Math.max(0, terminal.rows - 1));
    fitRef.current?.();
  }, [fontFamily, fontSize, lineHeight, colorTheme, colorOverrides, smartHighlight]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal === null) return;
    terminal.reset();
    const nextTheme = resolveTerminalViewTheme(
      { colorTheme, colorOverrides, smartHighlight },
      { background: "", foreground: "" },
    );
    const rendered = rawData.length > 0
      ? highlightPlainTerminalOutput(rawData, nextTheme.highlightPalette)
      : "";
    if (rendered.length > 0) {
      terminal.write(rendered, () => {
        terminal.scrollToBottom();
        fitRef.current?.();
      });
    }
  }, [rawData, colorTheme, colorOverrides, smartHighlight]);

  useEffect(() => {
    if (active) fitRef.current?.();
  }, [active]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!active || onReconnect === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "r" && event.key !== "R") return;
    event.preventDefault();
    event.stopPropagation();
    onReconnect();
  };

  return (
    <div
      ref={surfaceRef}
      className="aster-terminal-surface h-full min-h-0 w-full p-2 outline-none"
      style={{ background: resolvedSurfaceTheme.background }}
      aria-label="终端彩色回放"
      tabIndex={0}
      onClick={() => surfaceRef.current?.focus({ preventScroll: true })}
      onKeyDown={handleKeyDown}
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
                  sourceLabel,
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
