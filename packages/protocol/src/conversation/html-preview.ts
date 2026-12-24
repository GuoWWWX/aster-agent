import { z } from "zod";
import { artifactDisplayRefSchema } from "./artifact-reference.js";
import { codeBlockReferenceSchema } from "./code-block-reference.js";
import { relativeProjectPathSchema } from "../workspace/project.js";
export const codePreviewLanguageSchema = z.enum(["html", "react", "vue"]);
export type CodePreviewLanguage = z.infer<typeof codePreviewLanguageSchema>;

/** The renderer, presentation tool and preview server share the same entry types. */
export function previewFileLanguage(path: string): CodePreviewLanguage | "svg" | null {
  switch (/\.([a-z]+)$/iu.exec(path)?.[1]?.toLowerCase()) {
    case "html":
    case "htm": return "html";
    case "jsx":
    case "tsx": return "react";
    case "vue": return "vue";
    case "svg": return "svg";
    default: return null;
  }
}

const presentationPathSchema = relativeProjectPathSchema.min(1).max(4096)
  .refine(value => previewFileLanguage(value) !== null && !/[:?#\r\n]/u.test(value), "Use a workspace-relative HTML, JSX, TSX, Vue or SVG file path.")
  .describe("Existing .html, .htm, .jsx, .tsx, .vue or .svg file relative to this workspace. Components must be self-contained.");
const pageTitle = z.string().trim().min(1).max(100).describe("Short, distinctive option name shown in the page selector.");
export const htmlPresentationPageSchema = z.discriminatedUnion("kind", [
  z.object({ title: pageTitle, kind: z.literal("file"), path: presentationPathSchema }).strict(),
  z.object({ title: pageTitle, kind: z.literal("code"), html: z.string().min(1).max(1_000_000).describe("Self-contained HTML, including fragments; no file is required.") }).strict(),
]);
const presentationPagesSchema = z.array(htmlPresentationPageSchema).min(2).max(12)
  .refine(pages => pages.reduce((length, page) => length + (page.kind === "code" ? page.html.length : 0), 0) <= 1_000_000,
    "Combined inline HTML cannot exceed 1,000,000 characters.");
const previewActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("click"), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("key"), key: z.enum(["Tab", "Enter", "Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Escape", "Home", "End"]) }).strict(),
]);
const presentHtmlFields = z.object({
  action: z.enum(["present", "capture", "inspect"]).default("present").describe("present delivers a preview; capture returns images. inspect is a legacy alias."),
  code: z.string().min(1).max(1_000_000).optional().describe("Self-contained HTML, a React default-exported component/JSX expression, or a Vue SFC."),
  sourceRef: z.union([artifactDisplayRefSchema, codeBlockReferenceSchema, z.literal("latest")]).optional().describe("Use latest for the latest complete assistant HTML/React/Vue code fence, or an exact returned sourceRef. Never repeat the source in arguments."),
  language: codePreviewLanguageSchema.default("html"),
  width: z.number().int().min(320).max(1920).default(1280),
  height: z.number().int().min(240).max(1440).default(800),
  frames: z.number().int().min(1).max(3).default(1).describe("For capture, request up to three phases of the same page; use more than one for animation."),
  intervalMs: z.number().int().min(100).max(2000).default(500).describe("Delay between captured frames; no extra browser setup is needed."),
  actions: z.array(previewActionSchema).max(12).default([]).describe("For capture, replay optional click(x,y) or key(key) actions on a fresh page before capturing. Coordinates must come from a same-size screenshot; Tab/Enter can check buttons without guessing."),
  path: presentationPathSchema.optional(),
  pages: presentationPagesSchema.optional().describe("Related alternatives for the user to compare and choose, presented in one paginated card. Use instead of path only when multiple options are requested."),
}).strict();
/** Historical tool records remain readable; new model calls use the reference-only schema below. */
export const presentHtmlInputSchema = presentHtmlFields.refine(input => [input.path, input.pages, input.code, input.sourceRef].filter(value => value !== undefined).length === 1, "Provide exactly one of path, pages, code or sourceRef.")
  .refine(input => input.action === "present" || input.pages === undefined, "Capture one source at a time using code or path.")
  .refine(input => input.actions.length === 0 || input.action !== "present", "Only capture accepts actions.")
  .refine(input => input.actions.every(action => action.action !== "click" || (action.x < input.width && action.y < input.height)), "Click coordinates must be inside the inspection viewport.");
export const presentHtmlToolInputSchema = presentHtmlFields.omit({ code: true, language: true }).extend({
  action: z.enum(["present", "capture"]).default("present").describe("capture returns screenshots from an isolated headless browser. Judge the images yourself. present displays an existing file or source reference."),
  width: z.number().int().min(320).max(1920).optional().describe("Optional browser viewport width. Omit to use the current application viewport; do not add mobile checks unless requested."),
  height: z.number().int().min(240).max(1440).optional(),
  pages: z.array(htmlPresentationPageSchema.options[0]).min(2).max(12).optional().describe("Existing preview files for explicitly requested comparisons. Inline snippets belong in assistant code fences."),
}).strict().refine(input => [input.path, input.pages, input.sourceRef].filter(value => value !== undefined).length === 1, "Provide exactly one of path, pages or sourceRef; output snippet source in a closed code fence first.")
  .refine(input => input.action !== "capture" || input.pages === undefined, "Capture one source at a time.")
  .refine(input => input.actions.length === 0 || input.action === "capture", "Only capture accepts actions.");
export const htmlPresentationResultSchema = z.object({
  ok: z.literal(true),
  value: z.object({ displayRef: artifactDisplayRefSchema.optional(), sourceRef: artifactDisplayRefSchema.optional(), presentation: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("html"), path: presentationPathSchema }).strict(),
    z.object({ kind: z.literal("code"), html: z.string().min(1).max(1_000_000), language: codePreviewLanguageSchema }).strict(),
    z.object({ kind: z.literal("html_gallery"), pages: presentationPagesSchema }).strict(),
  ]) }).strict(),
}).strict();
export const codeBlockPreviewReferenceSchema = z.object({ ok: z.literal(true), value: z.object({
  displayRef: codeBlockReferenceSchema, sourceRef: codeBlockReferenceSchema, language: codePreviewLanguageSchema,
}).passthrough().refine(value => value.displayRef === value.sourceRef, "A code fence display must reference its original source.") }).strict();
export type HtmlPresentationPage = z.infer<typeof htmlPresentationPageSchema>;

// Files stay in the preview server. Only an explicit source request can
// carry a large workspace document back to the renderer.
export const HTML_PREVIEW_FILE_BYTES = 32 * 1024 * 1024;
export const COMPONENT_PREVIEW_FILE_BYTES = 8 * 1024 * 1024;
const owner = { conversationId: z.string().uuid() };
export const htmlPreviewRequestSchema = z.discriminatedUnion("kind", [
  z.object({ ...owner, kind: z.literal("reference"), sourceRef: codeBlockReferenceSchema }).strict(),
  z.object({ ...owner, kind: z.literal("file"), path: z.string().trim().min(1).max(4096) }).strict(),
  z.object({ ...owner, kind: z.literal("code"), html: z.string().min(1).max(1_000_000), language: codePreviewLanguageSchema.optional() }).strict(),
  z.object({ ...owner, kind: z.literal("source"), id: z.string().uuid() }).strict(),
  z.object({ ...owner, kind: z.literal("release"), id: z.string().uuid() }).strict(),
  z.object({ ...owner, kind: z.literal("browser"), id: z.string().uuid(), external: z.boolean().optional() }).strict(),
]);
export const htmlPreviewSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(4096),
  url: z.string().url().refine(value => { const url = new URL(value); return url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password; }),
  source: z.string().max(HTML_PREVIEW_FILE_BYTES).optional(),
}).strict();
export const htmlPreviewResponseSchema = htmlPreviewSchema.nullable();
export const HTML_PREVIEW_MAX_HEIGHT = 20_000;
export const htmlPreviewResizeMessageSchema = z.object({
  type: z.literal("html-preview.resize"),
  id: z.string().uuid(),
  height: z.number().int().min(1).max(HTML_PREVIEW_MAX_HEIGHT),
}).strict();
export type HtmlPreviewRequest = z.infer<typeof htmlPreviewRequestSchema>;
export type HtmlPreview = z.infer<typeof htmlPreviewSchema>;
