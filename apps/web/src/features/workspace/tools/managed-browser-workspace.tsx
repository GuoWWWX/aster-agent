import { IconButton, LoadingState, showMessage, Spinner } from "@agent/ui";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  EllipsisVertical,
  ExternalLink,
  RefreshCw,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from "react";

import type {
  ManagedBrowserCommandInput,
  ManagedBrowserSession,
  ManagedBrowserWorkspaceAddAction,
  ManagedBrowserWorkspaceTabAction,
} from "@agent/protocol";

import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { formatBrowserSourceLabel } from "../../../components/selection/text-selection-actions.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { BrowserNavigationWarning } from "./browser-navigation-warning.js";
import { useManagedBrowserBounds } from "./use-managed-browser-bounds.js";

type BrowserToolbarCommand = Exclude<
  ManagedBrowserCommandInput["command"],
  | "setColorScheme"
  | "showDownloads"
  | "showFind"
  | "showMenu"
  | "showWorkspaceAddMenu"
  | "showWorkspaceTabMenu"
>;

export type ManagedBrowserWorkspaceMenuRequest =
  | {
    canCreateSideChat: boolean;
    canOpenGitReview: boolean;
    canOpenTerminal: boolean;
    id: number;
    kind: "add";
    x: number;
    y: number;
  }
  | {
    canCloseOthers: boolean;
    id: number;
    kind: "tab";
    x: number;
    y: number;
  };

export function ManagedBrowserWorkspace({
  active,
  agentClient,
  colorScheme,
  conversationId,
  initialUrl,
  menuRequest,
  session,
  onSessionChanged,
  onWorkspaceAddMenuAction,
  onWorkspaceTabMenuAction,
}: {
  active: boolean;
  agentClient: AgentClient;
  colorScheme: "light" | "dark";
  conversationId?: string;
  initialUrl: string;
  menuRequest: ManagedBrowserWorkspaceMenuRequest | null;
  session: ManagedBrowserSession | null;
  onSessionChanged: (session: ManagedBrowserSession) => void;
  onWorkspaceAddMenuAction: (action: ManagedBrowserWorkspaceAddAction) => void;
  onWorkspaceTabMenuAction: (action: ManagedBrowserWorkspaceTabAction) => void;
}): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const onSessionChangedRef = useRef(onSessionChanged);
  const onWorkspaceAddMenuActionRef = useRef(onWorkspaceAddMenuAction);
  const onWorkspaceTabMenuActionRef = useRef(onWorkspaceTabMenuAction);
  const sessionRef = useRef(session);
  const openingRef = useRef(false);
  const pendingAddress = useRef<string | null>(null);
  const submitting = useRef<{ sessionId: string; url: string; request: number } | null>(null);
  const handledMenuRequestIdRef = useRef<number | null>(null);
  const [address, setAddress] = useState(session?.url ?? initialUrl);
  const addressRef = useRef(address);
  const [openFailed, setOpenFailed] = useState(false);
  const navigation = useRef(0);
  const editingAddress = useRef(false);
  const reportError = useCallback((reason: unknown, fallback: string): void => {
    if (!mountedRef.current) return;
    const message = typeof reason === "string" ? reason : getUserErrorMessage(reason, fallback);
    const code = /\bERR_[A-Z0-9_]+\b/u.exec(message)?.[0];
    // Navigation can report the same failure through both did-fail-load and IPC.
    // Never put a search URL or Electron's raw exception in a notification.
    const title = code === "ERR_ABORTED" ? "网页加载已取消，请重试。"
      : code ? fallback + "（" + code + "）"
      : /内部错误|https?:\/\//iu.test(message) ? fallback : message || fallback;
    showMessage({ id: "managed-browser:" + (sessionRef.current?.sessionId ?? "open"), type: "error", title });
  }, []);
  const showFind = useCallback((): void => {
    const current = sessionRef.current;
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (current === null || bounds === undefined || bounds.width === 0) return;
    void agentClient.commandManagedBrowser({
      command: "showFind",
      sessionId: current.sessionId,
      x: Math.max(0, Math.round(bounds.right)),
      y: Math.max(0, Math.round(bounds.top)),
    }).catch((reason: unknown) => reportError(reason, "页面查找打开失败。"));
  }, [agentClient, reportError]);
  const failure = session?.navigationError;
  const guestId = session?.embedded && active && !failure ? "aster-browser-" + session.sessionId : null;
  useLayoutEffect(() => {
    if (!guestId) return;
    // Bind after React commits the anchor. Contained layouts need a change
    // on the guest itself when the first surface becomes available.
    const guest = document.getElementById(guestId);
    if (!guest) return;
    guest.style.setProperty("position-anchor", "--" + guestId);
    guest.setAttribute("data-surface-active", "");
    return () => {
      guest.removeAttribute("data-surface-active");
      guest.style.removeProperty("position-anchor");
    };
  }, [guestId]);
  const { isProxyVisible, previewProxy } = useManagedBrowserBounds({
    active: active && !failure,
    agentClient,
    isLoading: session?.isLoading ?? false,
    sessionId: session?.embedded ? null : session?.sessionId ?? null,
    surfaceRef,
  });

  useEffect(() => {
    onSessionChangedRef.current = onSessionChanged;
    onWorkspaceAddMenuActionRef.current = onWorkspaceAddMenuAction;
    onWorkspaceTabMenuActionRef.current = onWorkspaceTabMenuAction;
  }, [onSessionChanged, onWorkspaceAddMenuAction, onWorkspaceTabMenuAction]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    addressRef.current = address;
  }, [address]);

  useEffect(() => {
    mountedRef.current = true;
    navigation.current++;
    const dispose = agentClient.onManagedBrowserEvent((event) => {
      if (event.type === "state") {
        if (event.session.sessionId !== sessionRef.current?.sessionId) return;
        sessionRef.current = event.session;
        if (!editingAddress.current && !event.session.isLoading) setAddress(event.session.url);
        onSessionChangedRef.current(event.session);
        return;
      }
      if (event.type === "requestFind") {
        if (event.sessionId === sessionRef.current?.sessionId) showFind();
        return;
      }
      if (event.type === "openSettings") {
        if (event.sessionId !== sessionRef.current?.sessionId) return;
        const workbench = useWorkbenchUiStore.getState();
        workbench.setSettingsSection("browser");
        workbench.setSettings();
        return;
      }
      if (event.type === "workspaceAddMenu") {
        if (event.sessionId === sessionRef.current?.sessionId) {
          onWorkspaceAddMenuActionRef.current(event.action);
        }
        return;
      }
      if (event.type === "workspaceTabMenu") {
        if (event.sessionId === sessionRef.current?.sessionId) {
          onWorkspaceTabMenuActionRef.current(event.action);
        }
        return;
      }
      if (event.type === "openGlobalSearch" || event.type === "agentInteraction") return;
      if (event.type === "quoteSelection") {
        if (event.sessionId !== sessionRef.current?.sessionId) return;
        const pageUrl = event.pageUrl.trim();
        useWorkbenchUiStore.getState().quoteTextToComposer({
          sourceKind: "browser",
          sourceLabel: formatBrowserSourceLabel(event.pageTitle, pageUrl),
          ...(pageUrl.length > 0 ? { sourceDetail: pageUrl } : {}),
          text: event.text,
        });
        return;
      }
      if (event.sessionId === sessionRef.current?.sessionId) reportError(event.message, "网页加载失败，请重试。");
    });
    return () => {
      mountedRef.current = false;
      dispose();
      const current = sessionRef.current;
      // StrictMode replays effects synchronously; only a real unmount loses ownership.
      queueMicrotask(() => {
        if (!mountedRef.current && current !== null) {
          void agentClient.closeManagedBrowser({ sessionId: current.sessionId }).catch(() => undefined);
        }
      });
    };
  }, [agentClient, reportError, showFind]);

  const navigateTo = useCallback((sessionId: string, url: string): void => {
    editingAddress.current = false;
    if (submitting.current?.sessionId === sessionId && submitting.current.url === url
      && submitting.current.request === navigation.current) return;
    const request = ++navigation.current;
    submitting.current = { sessionId, url, request };
    void agentClient.navigateManagedBrowser({ sessionId, url }).catch((reason: unknown) => {
      if (request !== navigation.current || sessionId !== sessionRef.current?.sessionId) return;
      reportError(reason, "网页加载失败，请重试。");
    }).finally(() => {
      if (submitting.current?.request === request) submitting.current = null;
    });
  }, [agentClient, reportError]);

  const openBrowser = useCallback((initialAddress: string): void => {
    if (sessionRef.current !== null || openingRef.current) return;
    openingRef.current = true;
    editingAddress.current = false;
    setOpenFailed(false);
    void agentClient.openManagedBrowser({ ...(initialAddress.length === 0 ? {} : { url: initialAddress }),
      ...(conversationId === undefined ? {} : { conversationId }) }).then((opened) => {
      if (!mountedRef.current) {
        return agentClient.closeManagedBrowser({ sessionId: opened.sessionId });
      }
      sessionRef.current = opened;
      const pending = pendingAddress.current;
      pendingAddress.current = null;
      if (!editingAddress.current && !pending) setAddress(opened.url);
      onSessionChangedRef.current(opened);
      if (pending && pending !== initialAddress) navigateTo(opened.sessionId, pending);
    }).catch((reason: unknown) => {
      pendingAddress.current = null;
      if (mountedRef.current) setOpenFailed(true);
      reportError(reason, "内置浏览器启动失败。");
    }).finally(() => {
      openingRef.current = false;
    });
  }, [agentClient, conversationId, navigateTo, reportError]);

  useEffect(() => {
    if (active && session === null) openBrowser(addressRef.current.trim());
  }, [active, openBrowser, session]);

  useEffect(() => {
    if (menuRequest == null || handledMenuRequestIdRef.current === menuRequest.id) return;
    const current = sessionRef.current;
    if (current === null) return;
    handledMenuRequestIdRef.current = menuRequest.id;
    const commandInput: ManagedBrowserCommandInput = menuRequest.kind === "add"
      ? {
        canCreateSideChat: menuRequest.canCreateSideChat,
        canOpenGitReview: menuRequest.canOpenGitReview,
        canOpenTerminal: menuRequest.canOpenTerminal,
        command: "showWorkspaceAddMenu",
        sessionId: current.sessionId,
        x: menuRequest.x,
        y: menuRequest.y,
      }
      : {
        canCloseOthers: menuRequest.canCloseOthers,
        command: "showWorkspaceTabMenu",
        sessionId: current.sessionId,
        x: menuRequest.x,
        y: menuRequest.y,
      };
    void agentClient.commandManagedBrowser(commandInput).catch((reason: unknown) => {
      reportError(reason, "无法打开工作区菜单。");
    });
  }, [agentClient, menuRequest, reportError, session?.sessionId]);

  useEffect(() => {
    const current = sessionRef.current;
    if (current === null) return;
    void agentClient.commandManagedBrowser({
      colorScheme,
      command: "setColorScheme",
      sessionId: current.sessionId,
    }).catch((reason: unknown) => {
      reportError(reason, "无法同步浏览器主题。");
    });
  }, [agentClient, colorScheme, reportError, session?.sessionId]);

  const command = (value: BrowserToolbarCommand): void => {
    const current = sessionRef.current;
    if (current !== null) {
      if (value === "stop" || value === "reload" || value === "back" || value === "forward") {
        navigation.current++;
        editingAddress.current = false;
      }
      void agentClient.commandManagedBrowser({ command: value, sessionId: current.sessionId })
        .catch((reason: unknown) => reportError(reason, "浏览器操作失败。"));
    }
  };
  const showAnchoredMenu = (
    value: "showDownloads" | "showMenu",
    event: MouseEvent<HTMLButtonElement>,
  ): void => {
    const current = sessionRef.current;
    if (current === null) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    void agentClient.commandManagedBrowser({
      command: value,
      sessionId: current.sessionId,
      x: Math.max(0, Math.round(bounds.right)),
      y: Math.max(0, Math.round(bounds.bottom)),
    }).catch((reason: unknown) => reportError(reason, "浏览器菜单打开失败。"));
  };
  const navigate = (event: FormEvent): void => {
    event.preventDefault();
    const url = address.trim();
    if (!url) return;
    const current = sessionRef.current;
    if (current) navigateTo(current.sessionId, url);
    else if (openingRef.current) pendingAddress.current = url;
    else openBrowser(url);
  };
  const handleFindShortcut = (event: KeyboardEvent<HTMLElement>): void => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    if (event.key.toLocaleLowerCase() !== "f") return;
    event.preventDefault();
    showFind();
  };

  const canOpenExternal = session !== null && /^https?:\/\//iu.test(session.url.trim());

  return (
    <section className="flex h-full min-h-0 min-w-0 w-full flex-col overflow-hidden bg-[var(--app-panel)]" aria-label="内置浏览器" data-managed-browser-workspace onKeyDownCapture={handleFindShortcut}>
      <form className="flex h-11 flex-none items-center gap-1 border-b border-[var(--app-border)] px-2" onSubmit={navigate}>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            disabled={!session?.canGoBack}
            iconMotion="nudge-left"
            label="后退"
            size="toolbar"
            variant="quiet"
            onClick={() => command("back")}
          >
            <ArrowLeft aria-hidden="true" size={15} />
          </IconButton>
          <IconButton
            disabled={!session?.canGoForward}
            iconMotion="nudge-right"
            label="前进"
            size="toolbar"
            variant="quiet"
            onClick={() => command("forward")}
          >
            <ArrowRight aria-hidden="true" size={15} />
          </IconButton>
          <IconButton
            iconMotion={session?.isLoading ? "none" : "spin-cw"}
            label={session?.isLoading ? "停止" : "刷新"}
            size="toolbar"
            variant="quiet"
            onClick={() => command(session?.isLoading ? "stop" : "reload")}
          >
            {session?.isLoading ? <X aria-hidden="true" size={15} /> : <RefreshCw aria-hidden="true" size={15} />}
          </IconButton>
        </div>
        <input aria-label="网址或搜索内容" className="h-7 min-w-0 flex-1 rounded-md border border-[var(--app-border)] bg-[var(--app-input)] px-2 text-xs outline-none focus:border-[var(--app-accent)]" placeholder="输入网址或搜索内容" value={address} onChange={(event) => { editingAddress.current = true; setAddress(event.target.value); }} onFocus={(event) => event.currentTarget.select()} />
        {session === null && !openFailed ? <Spinner aria-hidden="true" className="text-[var(--app-muted-foreground)]" size={15} /> : null}
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            disabled={!canOpenExternal}
            iconMotion="lift"
            label="在本地默认浏览器中打开"
            size="toolbar"
            variant="quiet"
            onClick={() => command("openExternal")}
          >
            <ExternalLink aria-hidden="true" size={15} />
          </IconButton>
          <IconButton iconMotion="lift" label="下载内容" size="toolbar" variant="quiet" onClick={(event) => showAnchoredMenu("showDownloads", event)}>
            <Download aria-hidden="true" size={15} />
          </IconButton>
          <IconButton iconMotion="pulse" label="浏览器菜单" size="toolbar" variant="quiet" onClick={(event) => showAnchoredMenu("showMenu", event)}>
            <EllipsisVertical aria-hidden="true" size={15} />
          </IconButton>
        </div>
      </form>
      <div
        className="relative min-h-0 flex-1 overflow-hidden bg-[var(--app-canvas)]"
        data-managed-browser-surface
        style={guestId ? { anchorName: "--" + guestId } : undefined}
        ref={surfaceRef}
      >
        {failure && session ? (
          <BrowserNavigationWarning key={session.url + failure.code} url={session.url} error={failure} onAction={command} />
        ) : isProxyVisible && previewProxy !== null ? (
          <img
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 block max-w-none select-none"
            data-managed-browser-proxy="true"
            draggable={false}
            src={`data:${previewProxy.snapshot.mimeType};base64,${previewProxy.snapshot.data}`}
            style={{
              height: `${previewProxy.height}px`,
              width: `${previewProxy.width}px`,
            }}
          />
        ) : null}
        {session === null && !openFailed ? <LoadingState label="正在打开浏览器…" className="h-full" /> : null}
      </div>
    </section>
  );
}
