import { useEffect, useEffectEvent, useRef, useState, type MouseEvent } from "react";
import { ClipboardCopy, Copy, Download, Expand, ExternalLink, FolderOpen } from "lucide-react";
import { appMessage, LoadingState, MenuItem } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import type { ConversationAttachment } from "@agent/protocol";
import { useViewportActivation } from "@/shared/ui/use-viewport-activation.js";
import { useAgentMarkdownWorkspace } from "../../../components/markdown/markdown-workspace.js";
import { WorkspaceFileContextMenu, type WorkspaceFileContextMenuTarget } from "../../../components/markdown/workspace-file-context-menu.js";
import { useMediaPreview, type MediaPreviewImage } from "../../../components/media/media-preview-request.js";
import { copyPreviewImage } from "../../../components/media/image-preview-viewer.js";

type Source = { attachment: ConversationAttachment } | { projectId: string; path: string };

export function ToolImageThumbnail({ agentClient, source, preview, standalone = false }: {
  agentClient: AgentClient;
  source: Source;
  preview: MediaPreviewImage;
  standalone?: boolean;
}) {
  const workspace = useAgentMarkdownWorkspace();
  const host = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const active = useViewportActivation(host);
  const openPreview = useMediaPreview();
  const [menu, setMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; url: string | null } | null>(null);
  const load = useEffectEvent(() => preview.load());
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const key = preview.key;
    void load().then(url => { if (!disposed) setLoaded({ key, url }); })
      .catch(() => { if (!disposed) setLoaded({ key, url: null }); });
    return () => { disposed = true; };
  }, [active, agentClient, preview.key]);

  const url = loaded?.key === preview.key ? loaded.url : undefined;
  const attachment = "attachment" in source ? source.attachment : null;
  const projectId = "projectId" in source ? source.projectId : null;
  const inCurrentWorkspace = projectId !== null && workspace.projectId === projectId;
  const label = preview.label;
  const dismiss = () => setMenu(null);
  const open = () => {
    dismiss();
    if (url) openPreview({ src: url, imageKey: preview.key, title: label, alt: label });
  };
  const showMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const point = { x: event.clientX, y: event.clientY };
    if ("path" in source) setMenu({ ...point, path: source.path });
    else {
      const { id, name, source: origin } = source.attachment;
      const ext = name.match(/\.[a-z0-9]+$/iu)?.[0].toLowerCase() ?? "";
      const fileName = origin === "browser" || origin === "computer" ? id + ext : name;
      setMenu({ ...point, path: "attachments/" + id + ext, fileName, inWorkspace: false });
    }
  };
  const fileAction = async (action: "reveal" | "open" | "copyPath") => {
    dismiss();
    if (!attachment || !agentClient.conversationImageFileAction) return;
    try {
      await agentClient.conversationImageFileAction({
        action, attachmentId: attachment.id, conversationId: attachment.conversationId,
      });
      if (action === "copyPath") appMessage.success("已复制绝对路径");
    } catch { appMessage.error("图片文件操作失败，请确认文件仍然存在"); }
  };
  return <div className={standalone ? "conversation-attachment conversation-attachment--image-preview" : "h-24 w-24 shrink-0"} ref={host}>
    {url === undefined ? <LoadingState label="正在读取图片…" compact className="h-full w-full" />
      : url === null ? <p className="m-0 text-[var(--app-muted-foreground)]" role="status">{attachment?.source === "browser" ? "截图无法读取，可能已被清理。" : "图片无法读取，可能已被清理。"}</p>
      : <button type="button" aria-label={attachment?.source === "browser" ? "放大网页截图" : `预览图片 ${"path" in source ? source.path : label}`}
          className={standalone ? "conversation-attachment__image-button" : "block h-full w-full overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-0 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"}
          title={label} onClick={open} onContextMenu={showMenu}>
          <img ref={image} src={url} alt={label} className="block h-full w-full object-contain" />
        </button>}
    {url && menu && <WorkspaceFileContextMenu target={menu} onDismiss={dismiss}
      agentClient={agentClient} projectId={projectId} projectRootPath={inCurrentWorkspace ? workspace.projectRootPath : null}
      onOpenFile={inCurrentWorkspace ? workspace.onOpenFile : undefined}>
      <MenuItem onClick={open}><Expand size={15} />查看大图</MenuItem>
      <MenuItem onClick={() => { dismiss(); if (image.current) void copyPreviewImage(image.current); }}>
        <Copy size={15} />复制图片
      </MenuItem>
      <MenuItem onClick={() => {
        dismiss();
        const link = document.createElement("a");
        link.href = url;
        link.download = menu.fileName ?? label;
        link.click();
      }}><Download size={15} />图片另存为</MenuItem>
      {attachment && agentClient.conversationImageFileAction && <>
        <MenuItem onClick={() => void fileAction("copyPath")}><ClipboardCopy size={15} />复制绝对路径</MenuItem>
        <MenuItem onClick={() => void fileAction("reveal")}><FolderOpen size={15} />在资源管理器中打开</MenuItem>
        <MenuItem onClick={() => void fileAction("open")}><ExternalLink size={15} />用默认应用打开</MenuItem>
      </>}
    </WorkspaceFileContextMenu>}
  </div>;
}
