import type { ReactNode } from "react";
import { imageGenerationResultSchema, type ConversationTimelineItem } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { HtmlPreviewCard } from "../../../components/html-preview/html-preview-card.js";
import { HtmlPreviewGallery } from "../../../components/html-preview/html-preview-gallery.js";
import { GeneratedImagesResult } from "../tools/generated-images-result.js";
import { htmlPresentationDelivery, type HtmlDelivery } from "./html-presentations.js";

export function HtmlDeliveryPreview({ delivery, cacheTtlMs, onResize }: { delivery: HtmlDelivery; cacheTtlMs: number; onResize: () => void }) {
  return <div data-html-delivery={delivery.id}>
    {"pages" in delivery ? <HtmlPreviewGallery pages={delivery.pages} cacheTtlMs={cacheTtlMs} onResize={onResize} />
      : "sourceRef" in delivery ? <HtmlPreviewCard source={{ kind: "reference", sourceRef: delivery.sourceRef, language: delivery.language }} />
      : "code" in delivery ? <HtmlPreviewCard source={{ kind: "code", html: delivery.code, language: delivery.language }} />
      : <HtmlPreviewCard source={{ kind: "file", path: delivery.path }} />}
  </div>;
}

const imageRefsByItem = new WeakMap<ConversationTimelineItem, string | null>();

function imageArtifactRef(item: Extract<ConversationTimelineItem, { kind: "tool" }>): string | null {
  if (item.result === null) return null;
  const cached = imageRefsByItem.get(item);
  if (cached !== undefined) return cached;
  let ref: string | null = null;
  try {
    const parsed = imageGenerationResultSchema.safeParse(JSON.parse(item.result));
    if (parsed.success && parsed.data.value.displayRef !== undefined && parsed.data.value.images.length > 0
      && parsed.data.value.images.every(image => image.conversationId === item.conversationId && image.messageId === item.id)) {
      ref = parsed.data.value.displayRef;
    }
  } catch { /* An unsuccessful tool has no displayable artifact. */ }
  imageRefsByItem.set(item, ref);
  return ref;
}

/** Markdown can only select existing outputs; it never supplies a file path or source code. */
export function conversationArtifacts(timeline: readonly ConversationTimelineItem[], agentClient: AgentClient,
  options: { cacheTtlMs: number; onResize: () => void }): ReadonlyMap<string, { toolId: string; content: ReactNode }> {
  const artifacts = new Map<string, { toolId: string; content: ReactNode }>();
  for (const item of timeline) {
    const html = htmlPresentationDelivery(item);
    if (html?.displayRef !== undefined) artifacts.set(html.displayRef, { toolId: item.id, content: <HtmlDeliveryPreview delivery={html} {...options} /> });
    if (item.kind !== "tool" || item.name !== "generate_images" || item.result === null) continue;
    const ref = imageArtifactRef(item);
    if (ref !== null) artifacts.set(ref, { toolId: item.id, content: <GeneratedImagesResult agentClient={agentClient} item={item} /> });
  }
  return artifacts;
}
