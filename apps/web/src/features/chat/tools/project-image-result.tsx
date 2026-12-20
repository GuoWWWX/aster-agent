import type { AgentClient } from "@agent/client";
import { readProjectPreviewImageInputSchema } from "@agent/protocol";
import { loadWorkspaceImage, projectImageKey } from "../../../components/markdown/workspace-images.js";
import type { MediaPreviewImage } from "../../../components/media/media-preview-request.js";
import { ToolImageThumbnail } from "./tool-image-thumbnail.js";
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

export function projectPreviewImage(agentClient: AgentClient, image: { path: string; projectId: string }): MediaPreviewImage {
  return {
    key: projectImageKey(image.projectId, image.path),
    label: fileNameFromPath(image.path),
    load: () => loadWorkspaceImage(agentClient, image.projectId, image.path),
  };
}

export function ProjectImageResult({ agentClient, payload }: { agentClient: AgentClient; payload: string }) {
  let source;
  try { source = parseImage(payload); }
  catch { return <p role="alert">图片结果无效</p>; }
  return <ToolImageThumbnail standalone agentClient={agentClient} source={source} preview={projectPreviewImage(agentClient, source)} />;
}
