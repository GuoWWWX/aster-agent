import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { AgentClient } from "@agent/client";

const BRIDGE_MARKER = "aster-plugin-extension-bridge-v1";

function readCssTokenValue(token: string, fallback: string): string {
  if (typeof document === "undefined" || document.documentElement === null) return fallback;
  const computed = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  return computed.length > 0 ? computed : fallback;
}

function buildInjectedDocumentHtml(rawHtml: string): string {
  const themeStyle = [
    `<style data-aster-bridge="${BRIDGE_MARKER}">`,
    ":root {",
    `  --app-canvas: ${readCssTokenValue("--app-canvas", "#ffffff")};`,
    `  --app-panel: ${readCssTokenValue("--app-panel", "#f8fafc")};`,
    `  --app-foreground: ${readCssTokenValue("--app-foreground", "#0f172a")};`,
    `  --app-muted-foreground: ${readCssTokenValue("--app-muted-foreground", "#64748b")};`,
    `  --app-border: ${readCssTokenValue("--app-border", "#e2e8f0")};`,
    `  --app-accent: ${readCssTokenValue("--app-accent", "#2563eb")};`,
    "}",
    "</style>",
  ].join("\n");

  if (rawHtml.includes("</head>")) {
    return rawHtml.replace("</head>", `${themeStyle}\n</head>`);
  }
  return `${themeStyle}\n${rawHtml}`;
}

type FrameLoadState = {
  readonly error: string | null;
  readonly html: string | null;
  readonly key: string;
};

/** Renders a plugin-contributed HTML view inside a strict sandboxed iframe without host origin access. */
export function PluginExtensionFrame({
  agentClient,
  className,
  entryPath,
  kind,
  payload,
  pluginId,
  title,
}: {
  agentClient?: AgentClient | undefined;
  className?: string | undefined;
  entryPath: string;
  kind: "file-viewer" | "tool-renderer" | "workspace-tab";
  payload: Record<string, unknown>;
  pluginId: string;
  title: string;
}): ReactElement {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const entryKey = `${pluginId}:${entryPath}`;
  const [loadState, setLoadState] = useState<FrameLoadState | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  useEffect(() => {
    if (agentClient === undefined) return;
    let cancelled = false;
    void agentClient
      .readPluginUiEntry({ entryPath, pluginId })
      .then((result) => {
        if (!cancelled) {
          setLoadState({ error: null, html: result.html, key: entryKey });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadState({
            error: error instanceof Error ? error.message : "加载插件视图失败。",
            html: null,
            key: entryKey,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [agentClient, entryKey, entryPath, pluginId]);

  const activeState = loadState?.key === entryKey ? loadState : null;
  const errorMessage =
    agentClient === undefined
      ? "当前运行环境不支持加载外部插件视图。"
      : (activeState?.error ?? null);
  const rawHtml = activeState?.html ?? null;

  const srcDoc = useMemo(
    () => {
      if (rawHtml === null) return undefined;
      const html = buildInjectedDocumentHtml(rawHtml);
      if (kind !== "file-viewer") return html;
      const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:; base-uri 'none'; form-action 'none'">`;
      return "<!doctype html>" + policy + html;
    },
    [kind, rawHtml],
  );

  const frameReady = loadedKey === entryKey;

  useEffect(() => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!frameReady || targetWindow == null) return;
    targetWindow.postMessage(
      {
        kind,
        payload,
        pluginId,
        type: "aster:context",
      },
      "*",
    );
  }, [frameReady, kind, payload, pluginId]);

  if (errorMessage !== null) {
    return (
      <div
        role="alert"
        className="flex h-full min-h-[120px] items-center justify-center rounded-[var(--app-radius)] border border-[var(--app-danger)]/35 bg-[var(--app-danger)]/10 p-4 text-[length:var(--app-font-size-control)] text-[var(--app-danger)]"
      >
        {errorMessage}
      </div>
    );
  }

  if (srcDoc === undefined) {
    return (
      <div
        role="status"
        className="flex h-full min-h-[120px] items-center justify-center text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]"
      >
        正在加载扩展视图…
      </div>
    );
  }

  return (
    <iframe
      key={entryKey}
      ref={iframeRef}
      className={className ?? "h-full min-h-[240px] w-full border-0 bg-transparent"}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      title={title}
      onLoad={() => setLoadedKey(entryKey)}
    />
  );
}
