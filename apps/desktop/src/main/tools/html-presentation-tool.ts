import { isRecord, previewFileLanguage, codeBlockReferenceSchema, htmlPresentationResultSchema, presentHtmlInputSchema, presentHtmlToolInputSchema, resolveMessageCodeBlock, type ConversationToolItem } from "@agent/protocol";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { toolErrorContent } from "@agent/core";
import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseToolArguments, ToolArgumentsError } from "@agent/core";
import { HTML_PREVIEW_MAX_BYTES, readPreviewBytes, resolvePreviewFile } from "../preview/html-preview-file.js";
import type { ToolExecution } from "./project-tool-registry.js";
import type { PreviewInspector } from "../preview/preview-inspector.js";

type PresentationSource = Partial<Pick<z.infer<typeof presentHtmlInputSchema>, "code" | "language" | "path" | "pages">> & { sourceRef?: string };
type SourceHistoryItem = Pick<ConversationToolItem, "name" | "status" | "arguments" | "result">
  | { id: string; role: string; status: string; content: string };
const sourceResultSchema = z.object({ ok: z.literal(true), value: z.record(z.string(), z.unknown()) }).passthrough();

// Normalize only the discriminator. The same strict action, viewport and
// key limits still apply on execution and when replaying a saved reference.
function previewArguments(raw: string): Record<string, unknown> {
  const args = parseToolArguments(raw);
  // Never sample faster than the supported frame interval. Report the actual
  // interval in the receipt so callers can judge whether the evidence suffices.
  if ((args.action === "capture" || args.action === "inspect") && typeof args.intervalMs === "number"
    && Number.isInteger(args.intervalMs) && args.intervalMs > 0 && args.intervalMs < 100) {
    args.intervalMs = 100;
  }
  if (!Array.isArray(args.actions)) return args;
  return { ...args, actions: args.actions.map((entry: unknown) => {
    if (!isRecord(entry) || "action" in entry || (entry.type !== "click" && entry.type !== "key")) return entry;
    const { type, ...rest } = entry;
    return { ...rest, action: type };
  }) };
}

/** Resolve original source from the existing conversation history, including after restart. */
export function resolveHtmlPresentationSource(history: readonly SourceHistoryItem[], reference: string): PresentationSource | null {
  if (reference === "latest" || codeBlockReferenceSchema.safeParse(reference).success) {
    const block = resolveMessageCodeBlock(history.filter(item => "role" in item), reference);
    return block === null ? null : { code: block.code, language: block.language, sourceRef: block.sourceRef };
  }
  for (const item of [...history].reverse()) {
    if (!("name" in item) || item.name !== "present_html" || item.status !== "completed" || item.result === null) continue;
    try {
      const result = sourceResultSchema.safeParse(JSON.parse(item.result));
      if (!result.success || (result.data.value.sourceRef !== reference && result.data.value.displayRef !== reference)) continue;
      const args = presentHtmlInputSchema.safeParse(previewArguments(item.arguments));
      if (!args.success || args.data.sourceRef !== undefined) continue;
      const { code, language, path, pages } = args.data;
      return { code, language, path, pages };
    } catch { /* Ignore malformed historical tool records; never guess a replacement source. */ }
  }
  return null;
}

export class HtmlPresentationTool {
  public constructor(private readonly workspaceRoot: (conversationId: string) => Promise<string>, private readonly inspector: Pick<PreviewInspector, "inspect"> | null = null,
    private readonly readSource?: (conversationId: string, reference: string) => PresentationSource | null,
    private readonly viewport: () => { width: number; height: number } = () => ({ width: 1280, height: 800 }),
    private readonly librariesEnabled: () => boolean = () => false) {}

  public getDefinitions(allowInspection = true): ModelToolDefinition[] {
    return [{ name: "present_html", parameters: modelToolParameters(allowInspection ? presentHtmlToolInputSchema : presentHtmlToolInputSchema.safeExtend({ action: z.literal("present").default("present") })),
      description: "For UI save a self-contained .jsx/.tsx (React), .vue, HTML or SVG file first. Use bundled imports, no CDN. Prefer one component over scaffolding a project for a page. Wait for write or build success before capture. Local HTML and assets up to 32 MiB each, components/SVG 8 MiB. No gzip loaders or blob: imports. "
        + (this.librariesEnabled() ? "Preview imports auto-load and reuse antd (React), antdv-next and @antdv-next/icons or element-plus (Vue), echarts and dayjs. No npm install for these. " : "Optional preview libraries are disabled. ")
        + (allowInspection ? "Use action=capture with path for screenshots. For explicit inline snippets only, emit the complete code fence BEFORE capture with sourceRef=latest. Never send code arguments. Sample 1-3 frames at intervalMs=100-2000. For transitions set frames=3, intervalMs=100 with actions to sample before, during and after the last input. Use actions like {action:\"click\",x,y} for interaction. Omit dimensions for the current viewport. " : "Have an execution member verify the file. ")
        + "For one file, deliver ![Preview](App.jsx) alone using the actual relative path. No tool call or source copy for display. Use action=present for requested file comparisons only. For inline snippets use the exact returned displayRef. Use ui-verification before design. Check controls with actions." }];
  }

  public async execute(conversationId: string, rawArguments: string, signal: AbortSignal, allowInspection = true): Promise<ToolExecution> {
    try {
      signal.throwIfAborted();
      const args = previewArguments(rawArguments);
      // Recorded calls and older conversations may still use the old action name.
      const requested = presentHtmlToolInputSchema.parse(args.action === "inspect" ? { ...args, action: "capture" } : args);
      let source: PresentationSource = {};
      if (requested.sourceRef !== undefined) {
        const resolved = this.readSource?.(conversationId, requested.sourceRef);
        if (resolved == null) throw new ToolArgumentsError("Source reference is not available in this conversation.", [{ code: "invalid_reference", path: ["sourceRef"], message: "No image was captured. For a saved file use path instead of sourceRef. For inline snippets first emit a complete html/react/jsx/tsx/vue fence, then use sourceRef=latest or its exact returned reference." }]);
        source = resolved;
      }
      const sourceRef = source.sourceRef ?? requested.sourceRef ?? `artifact:${randomUUID()}`;
      const bounds = this.viewport();
      // A minimized window may report a zero content area. Keep explicit
      // mobile captures intact, without treating an empty host as a phone.
      const currentViewport = bounds.width >= 320 && bounds.height >= 240 ? bounds : { width: 1280, height: 800 };
      const input = presentHtmlInputSchema.parse({ ...requested, ...source, sourceRef: undefined,
        width: requested.width ?? Math.max(320, Math.min(1920, Math.floor(currentViewport.width))),
        height: requested.height ?? Math.max(240, Math.min(1440, Math.floor(currentViewport.height))) });
      const codeReference = codeBlockReferenceSchema.safeParse(sourceRef).success;
      const paths = input.path !== undefined ? [input.path] : input.pages?.flatMap(page => page.kind === "file" ? [page.path] : []) ?? [];
      if (paths.length > 0) {
        const root = await this.workspaceRoot(conversationId);
        for (const path of paths) {
          signal.throwIfAborted();
          const file = await resolvePreviewFile(root, path);
          // Capture reads the validated snapshot in HtmlPreviewServer.
          if (input.action !== "capture") await readPreviewBytes(file);
        }
      }
      const inlineBytes = Buffer.byteLength(input.code ?? "") + (input.pages?.reduce((bytes, page) => bytes + (page.kind === "code" ? Buffer.byteLength(page.html) : 0), 0) ?? 0);
      if (inlineBytes > HTML_PREVIEW_MAX_BYTES) throw new Error("方案中的 HTML 内容合计不能超过 1 MB。");
      signal.throwIfAborted();
      if (input.action === "capture") {
        if (!allowInspection || this.inspector === null) throw new Error("当前会话无法直接截图检查；请由具有执行权限的 Agent 验证，不要声称已经检查页面。");
        const inspected = await this.inspector.inspect({ source: input.path !== undefined ? { kind: "file", path: input.path, conversationId }
          : { kind: "code", html: input.code!, language: input.language, conversationId }, width: input.width, height: input.height,
          frames: input.frames, intervalMs: input.intervalMs, actions: input.actions, signal });
        if (inspected.isError) return inspected;
        const result = sourceResultSchema.parse(JSON.parse(inspected.content));
        const evidence = [
          "Screenshots only. Page closed.",
          input.actions?.length ? "Verify the visible effect of the input." : "For interactive UI test the main action before claiming it works. Include keyboard input where relevant.",
          result.value.frameOrder ? "Compare the indicator position across the three frames. A changed endpoint alone does not verify motion."
            : input.frames > 1 ? "For animation compare contacts across frames and verify linked motion in code. Preserve requested motion." : "",
        ].filter(Boolean).join(" ");
        return { ...inspected, content: JSON.stringify({ ...result, value: { ...result.value, intervalMs: input.intervalMs, sourceRef, language: input.path ? previewFileLanguage(input.path) : input.language,
          ...(input.path ? {
            path: input.path,
            note: evidence + " For authorized fixes use replace_in_file edits on this path, then recapture. "
              + `Deliver ![Preview](${input.path.split("/").map(encodeURIComponent).join("/")}) on its own line. No display tool call or source copy.`,
          } : codeReference ? { displayRef: sourceRef, note: evidence + " Deliver this unchanged version as [Preview](displayRef) in its own paragraph using the exact returned ID." } : {}) } }) };
      }
      if (codeReference) return { kind: "completed", isError: false, content: JSON.stringify({ ok: true, value: { displayRef: sourceRef, sourceRef, language: input.language } }) };
      const presentation = input.path !== undefined ? { kind: "html", path: input.path } : input.code !== undefined
        ? { kind: "code", html: input.code, language: input.language } : { kind: "html_gallery", pages: input.pages };
      const result = htmlPresentationResultSchema.parse({ ok: true, value: { presentation, sourceRef, displayRef: `artifact:${randomUUID()}` } });
      return { kind: "completed", isError: false, content: JSON.stringify(result) };
    } catch (error) {
      if (signal.aborted) throw error;
      return { kind: "completed", isError: true, content: toolErrorContent(error, "tool:present_html") };
    }
  }
}
