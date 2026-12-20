import type { ConversationAttachment } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { MediaPreviewImage } from "../../../components/media/media-preview-request.js";
import { ToolImageThumbnail } from "./tool-image-thumbnail.js";
import { imageDisplayName } from "../deliveries/conversation-image-preview.js";

export function attachmentPreviewImage(agentClient: AgentClient, image: ConversationAttachment): MediaPreviewImage {
  return {
    key: image.id,
    label: imageDisplayName(image),
    load: async () => {
      const result = await agentClient.readConversationAttachmentPreview({
        conversationId: image.conversationId, attachmentId: image.id,
      });
      return `data:${result.mimeType};base64,${result.data}`;
    },
  };
}

export function BrowserScreenshotResult({ agentClient, image, preview }: {
  agentClient: AgentClient;
  image: ConversationAttachment;
  preview?: MediaPreviewImage | undefined;
}) {
  return <ToolImageThumbnail agentClient={agentClient} source={{ attachment: image }}
    preview={preview ?? attachmentPreviewImage(agentClient, image)} />;
}
