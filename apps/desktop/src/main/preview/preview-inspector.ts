import { setTimeout } from "node:timers/promises";
import type { HtmlPreviewRequest, presentHtmlInputSchema } from "@agent/protocol";
import type { z } from "zod";
import type { ManagedBrowserAutomationPort } from "../windows/managed-browser-controller.js";
import type { ToolExecutionResult } from "../tools/project-tool-registry.js";
import { browserScreenshotAttachment } from "../tools/browser-screenshot-attachment.js";
import type { HtmlPreviewServer } from "./html-preview-server.js";

export type PreviewInspection = { source: Extract<HtmlPreviewRequest, { kind: "code" | "file" }>; width: number; height: number; frames: number; intervalMs: number; actions?: z.infer<typeof presentHtmlInputSchema>["actions"]; signal: AbortSignal };

/** Reuses the isolated preview and managed background browser, with no visible tab or persistent service. */
export class PreviewInspector {
  public constructor(private readonly previews: Pick<HtmlPreviewServer, "create" | "release">, private readonly browser: Pick<ManagedBrowserAutomationPort, "open" | "observe" | "capture" | "interact" | "close">) {}

  public async inspect(input: PreviewInspection): Promise<ToolExecutionResult> {
    input.signal.throwIfAborted();
    const preview = await this.previews.create(input.source);
    let sessionId: string | undefined;
    const close = (): void => { if (sessionId !== undefined) { const id = sessionId; sessionId = undefined; this.browser.close({ sessionId: id }); } };
    try {
      input.signal.throwIfAborted();
      const session = await this.browser.open({ url: preview.url }, { isolated: true, background: { width: input.width, height: input.height }, signal: input.signal });
      sessionId = session.sessionId;
      input.signal.addEventListener("abort", close, { once: true });
      // The isolated browser resolves open only after the preview has painted.
      const reference = { sessionId: session.sessionId };
      const actions = input.actions ?? [];
      // Short UI transitions are over by the normal settled screenshot.
      // Sample the last action only, preserving setup keys and the frame cap.
      const transition = actions.length > 0 && input.frames === 3 && input.intervalMs === 100;
      const modelAttachments: ReturnType<typeof browserScreenshotAttachment>[] = [];
      const capture = async () => {
        input.signal.throwIfAborted();
        const snapshot = await this.browser.capture(reference);
        input.signal.throwIfAborted();
        modelAttachments.push(browserScreenshotAttachment(snapshot, `preview-phase-${modelAttachments.length + 1}.jpg`));
      };
      for (const [index, action] of actions.entries()) {
        if (transition && index === actions.length - 1) await capture();
        input.signal.throwIfAborted();
        await this.browser.interact({ ...reference, ...(action.action === "click" ? { kind: "click", x: action.x, y: action.y, button: "left", clickCount: 1 } as const : { kind: "key", key: action.key, modifiers: [] } as const) });
        await setTimeout(100, undefined, { signal: input.signal });
      }
      if (actions.length > 0) {
        // For transitions the first capture has already primed the surface.
        // Otherwise discard Electron's potentially stale first hidden frame.
        if (transition) await capture();
        else await this.browser.capture(reference);
        await setTimeout(250, undefined, { signal: input.signal });
      }
      const observation = await this.browser.observe(reference);
      for (let frame = modelAttachments.length; frame < input.frames; frame += 1) {
        if (!transition && frame > 0) await setTimeout(input.intervalMs, undefined, { signal: input.signal });
        await capture();
      }
      return { kind: "completed", isError: false, content: JSON.stringify({ ok: true, value: { captured: true, width: input.width, height: input.height,
        frames: input.frames, intervalMs: input.intervalMs, actions,
        ...(transition ? { frameOrder: ["before last input", "after ~100 ms", "after settling"] } : {}), coordinateSpace: "screenshot_css_pixels", mimeType: modelAttachments[0]?.mimeType,
        observation: { text: observation.text, title: observation.title, viewport: observation.viewport },
        note: "Headless browser screenshots only. Page closed. No reusable URL, browserId or element references. No final presentation was delivered." } }), modelAttachments };
    } finally {
      input.signal.removeEventListener("abort", close);
      try { close(); } finally { this.previews.release(preview.id, input.source.conversationId); }
    }
  }
}
