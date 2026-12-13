import { isProjectPreviewImagePath } from "../../features/workspace/sidebar/sidebar-file-model.js";
import { parseWorkspaceFileReference } from "./workspace-file-link.js";
import type { AgentClient } from "@agent/client";
import type { MediaPreviewImage } from "../media/media-preview-request.js";

export function workspaceImagePath(href: string, root?: string | null): string | null {
  const parsed = parseWorkspaceFileReference(href, root);
  if (!parsed || parsed.startLine || /[\\/]$/u.test(href) || !isProjectPreviewImagePath(parsed.path)) return null;
  return parsed.path;
}

export async function loadWorkspaceImage(client: AgentClient, projectId: string, path: string): Promise<string> {
  const image = await client.readProjectPreviewImage({ projectId, sourcePath: path, path: path.split("/").at(-1)! });
  return `data:${image.mimeType};base64,${image.data}`;
}

export function projectImageKey(projectId: string, path: string): string {
  return `project:${projectId}:${path}`;
}

export function inlineImageSource(client: AgentClient, href: string, path: string, projectId?: string | null,
  conversationId?: string): MediaPreviewImage | null {
  // A literal ./attachments/... is a workspace directory. Bare attachment URIs
  // are resolved only against their owning conversation, never a different chat.
  const id = /^attachments\/([0-9a-f-]{36})\.[a-z0-9]+$/iu.exec(href)?.[1];
  if (id) {
    if (!conversationId) return null;
    return { key: id, label: "对话图片", load: async () => {
      const image = await client.readConversationAttachmentPreview({ attachmentId: id, conversationId });
      return `data:${image.mimeType};base64,${image.data}`;
    } };
  }
  if (!projectId) return null;
  return { key: projectImageKey(projectId, path), label: path, load: () => loadWorkspaceImage(client, projectId, path) };
}

// Only enhance completed Markdown. Keep the original file link so a failed read
// never removes access to the file menu, path tooltip or sidebar.
export function attachImageRows(host: HTMLElement, client: AgentClient | undefined, projectId: string | null | undefined, root?: string | null, conversationId?: string) {
  const images = new Map<HTMLImageElement, MediaPreviewImage>();
  const pieces = new Map<HTMLElement, HTMLImageElement>();
  const cleanup: Array<() => void> = [];
  for (const node of host.querySelectorAll<HTMLElement>("a[data-file-ref-href], img[data-action='preview-image']")) {
    if (node.closest("pre,code,button")) continue;
    const link = node instanceof HTMLAnchorElement;
    const src = link ? node.dataset.fileRefHref : node.dataset.workspaceSrc ?? node.getAttribute("src");
    const path = src ? workspaceImagePath(src, root) : null;
    const target = path && src && client ? inlineImageSource(client, src, path, projectId, conversationId) : null;
    if (link && (!target || node.querySelector("img"))) continue;
    const img = node instanceof HTMLImageElement ? node : document.createElement("img");
    if (link) {
      img.alt = node.textContent?.trim() || path!;
      img.role = "button";
      img.tabIndex = 0;
      img.dataset.action = "preview-image";
      img.setAttribute("aria-label", `预览图片：${img.alt}`);
    }
    if (target) {
      img.dataset.imageKey = target.key;
      images.set(img, target);
    }
    img.decoding = "async";
    img.loading = "lazy";
    pieces.set(node, img);
  }
  let disposed = false;
  const loaded = new Map<string, Promise<string>>();
  const load = (img: HTMLImageElement) => {
    const target = images.get(img);
    if (disposed || !target) return;
    images.delete(img);
    const request = loaded.get(target.key) ?? target.load();
    loaded.set(target.key, request);
    void request.then(src => {
      if (!disposed && img.isConnected) img.src = src;
    }).catch(() => {
      if (!disposed) img.dispatchEvent(new Event("error"));
    });
  };
  const observer = typeof IntersectionObserver === "undefined" || !images.size ? null : new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting && entry.target instanceof HTMLImageElement) {
      observer?.unobserve(entry.target);
      load(entry.target);
    }
  }, { rootMargin: "260px" });

  const visited = new Set<Node>();
  for (const [first] of pieces) {
    if (visited.has(first)) continue;
    const row = document.createElement("span");
    row.className = "agent-markdown__image-row";
    const nodes: HTMLElement[] = [];
    let cursor: ChildNode | null = first;
    while (cursor instanceof HTMLElement && pieces.has(cursor)) {
      nodes.push(cursor);
      visited.add(cursor);
      cursor = cursor.nextSibling;
      while (cursor?.nodeType === Node.TEXT_NODE && !cursor.textContent?.trim()) cursor = cursor.nextSibling;
    }
    const before = first.previousSibling;
    const inline = nodes.length === 1 && first instanceof HTMLAnchorElement
      && (before?.textContent?.trim() || cursor?.textContent?.trim());
    if (inline || first.closest("table")) row.dataset.inline = "true";
    first.before(row);
    for (const original of nodes) {
      const img = pieces.get(original)!;
      const cell = document.createElement("span");
      cell.className = "agent-markdown__image-cell";
      const marker = document.createComment("image");
      original.before(marker);
      row.append(cell);
      cell.append(img);
      if (img !== original) cell.append(original);
      const failed = () => {
        if (original !== img) img.hidden = true;
        else if (img.dataset.workspaceSrc) {
          img.hidden = true;
          const link = document.createElement("a");
          link.className = "agent-markdown__file-link";
          link.href = img.dataset.workspaceSrc;
          link.textContent = img.alt || img.dataset.workspaceSrc;
          cell.append(link);
        }
      };
      img.addEventListener("error", failed, { once: true });
      if (images.has(img)) {
        if (observer) observer.observe(img);
        else load(img);
      }
      cleanup.push(() => {
        img.removeEventListener("error", failed);
        if (original === img) img.hidden = false;
        marker.replaceWith(original);
      });
    }
    cleanup.push(() => row.remove());
  }
  return () => {
    disposed = true;
    observer?.disconnect();
    for (const undo of cleanup) undo();
  };
}
