import { LoadingState } from "@agent/ui";
import { useEffect, useState } from "react";
import { readProjectPreviewImageInputSchema } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useMediaPreview } from "../../../components/media/image-viewer.js";
import { fileNameFromPath } from "./workspace-tool-result-model.js";

function parseImage(payload: string) {
  const result: unknown = JSON.parse(payload);
  if (typeof result !== "object" || result === null || !("ok" in result) || result.ok !== true
    || !("value" in result) || typeof result.value !== "object" || result.value === null
    || !("image" in result.value) || typeof result.value.image !== "object" || result.value.image === null
    || !("projectId" in result.value.image) || !("path" in result.value.image)) throw new Error("Invalid image result");
  return readProjectPreviewImageInputSchema.parse({
    projectId: result.value.image.projectId, path: result.value.image.path, sourcePath: result.value.image.path,
  });
}

export async function loadProjectPreviewImageUrl(
  agentClient: AgentClient,
  image: { path: string; projectId: string },
): Promise<string> {
  const result = await agentClient.readProjectPreviewImage({
    projectId: image.projectId,
    sourcePath: image.path,
    path: fileNameFromPath(image.path),
  });
  return `data:${result.mimeType};base64,${result.data}`;
}

export function ProjectImageResult({
  agentClient,
  payload,
  variant = "default",
}: {
  agentClient: AgentClient;
  payload: string;
  variant?: "default" | "strip";
}) {
  const openPreview = useMediaPreview();
  const [preview, setPreview] = useState<{ payload: string; url: string | null; error: boolean } | null>(null);
  useEffect(() => {
    let disposed = false;
    const load = async () => {
      try {
        const image = parseImage(payload);
        const url = await loadProjectPreviewImageUrl(agentClient, image);
        if (!disposed) setPreview({ payload, url, error: false });
      } catch {
        if (!disposed) setPreview({ payload, url: null, error: true });
      }
    };
    void load();
    return () => { disposed = true; };
  }, [agentClient, payload]);
  let parsedImage: ReturnType<typeof parseImage>;
  try { parsedImage = parseImage(payload); }
  catch { return <p role="alert">图片结果无效</p>; }
  const imagePath = parsedImage.path;
  const current = preview?.payload === payload ? preview : null;
  const url = current?.url;
  if (variant === "strip") {
    if (current == null) return <LoadingState label="正在读取图片…" compact className="h-24 w-24 shrink-0" />;
    if (url == null) return <p className="m-0 text-[var(--app-muted-foreground)]" role="alert">图片无法加载</p>;
    return (
      <button
        type="button"
        aria-label={`预览图片 ${imagePath}`}
        title={imagePath}
        className="block h-24 w-24 shrink-0 overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-0 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
        onClick={() => openPreview({
          src: url,
          imageKey: `project:${parsedImage.projectId}:${imagePath}`,
          title: fileNameFromPath(imagePath),
          alt: imagePath,
        })}
      >
        <img src={url} alt={imagePath} className="block h-full w-full object-cover" />
      </button>
    );
  }
  return <div className="flex min-w-0 flex-col items-start gap-1">
    {url == null ? current?.error ? <p className="text-[var(--app-muted-foreground)]" role="alert">图片无法加载，文件可能已移动或删除</p> : <LoadingState label="正在读取图片…" compact className="w-full" /> : <span className="conversation-attachment conversation-attachment--image-preview"><button type="button" aria-label={`预览图片 ${imagePath}`} title="预览图片"
      className="conversation-attachment__image-button"
      onClick={() => openPreview({ src: url, imageKey: `project:${parsedImage.projectId}:${imagePath}`, title: imagePath, alt: imagePath })}>
      <img src={url} alt={imagePath} />
    </button></span>}
  </div>;
}
