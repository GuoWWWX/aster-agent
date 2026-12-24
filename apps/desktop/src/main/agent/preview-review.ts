import { parseResilientJsonObject, type ModelToolCall } from "@agent/core";
import { isRecord, resolveMessageCodeBlock } from "@agent/protocol";
import type { ToolExecutionResult } from "../tools/project-tool-registry.js";

// Local to a single user request. An older skill or a fenced example by
// itself must never start a new tool run. Only the model can choose a tool.
export class PreviewReview {
  private requested = false;
  private selector = false;
  private readonly previewRequested: boolean;
  private readonly skipCheck: boolean;

  constructor(request = "") {
    this.previewRequested = /预览|preview/iu.test(request) && !/静态|极简示意|static mockup/iu.test(request);
    this.skipCheck = /(?:不要|请勿|不必|不用|无需|禁止|别|不)(?:再|使用|调用|进行|做)?(?:预览|截图|运行|检查|验证|测试|工具)|只(?:要|输出|返回)(?:源码|代码)|(?:no|skip|without|do not) (?:tools?|checks?|previews?|tests?|screenshots?|run|execute|verification)|code only/iu.test(request);
  }
  private source: string | null = null;
  private reminded: string | null = null;
  private attempts = 0;
  private readonly capturedFiles = new Set<string>();
  private readonly revisedFiles = new Set<string>();

  observeReply(messageId: string, content: string): void {
    if (!content.includes("```") && !content.includes("~~~")) return;
    const block = resolveMessageCodeBlock([{ id: messageId, role: "assistant", status: "completed", content }], "latest");
    if (!block) return;
    this.source = block.sourceRef;
    // Only an explicit preview with actual controls can opt in without
    // loading a skill. A code sample in an explanation stays inert.
    this.selector = this.previewRequested && /role\s*=\s*["'](?:radiogroup|tablist|radio|tab)["']|<input\b[^>]*type=["']radio["']/iu.test(block.code);
    if (this.selector) this.requested = true;
  }

  observeTool(call: ModelToolCall, result: ToolExecutionResult, change?: ToolExecutionResult["fileChange"]): void {
    if (change && !result.isError && !result.status && this.capturedFiles.has(change.path)) {
      if (change.operation === "delete_file") {
        this.capturedFiles.delete(change.path);
        this.revisedFiles.delete(change.path);
      } else {
        this.revisedFiles.add(change.path);
      }
    }
    if (call.name !== "present_html" && call.name !== "load_skill") return;
    let args: Record<string, unknown>;
    try { args = parseResilientJsonObject(call.arguments); }
    catch { return; }
    if (call.name === "load_skill") {
      if (!result.isError && args.skillId === "ui-verification") this.requested = true;
      return;
    }
    if (args.action !== "capture" && args.action !== "inspect") return;
    const hasPixels = !result.isError && result.modelAttachments?.some(image =>
      image.kind === "image" && image.source === "browser" && image.data);
    if (typeof args.path === "string") {
      if (hasPixels) {
        this.capturedFiles.add(args.path);
        this.revisedFiles.delete(args.path);
      }
      return;
    }
    if (typeof args.sourceRef !== "string" || (args.sourceRef !== "latest" && !args.sourceRef.startsWith("codeblock:"))) return;
    this.requested = true;
    if (!this.source || !hasPixels) return;
    let receipt: unknown;
    try { receipt = JSON.parse(result.content); }
    catch { return; }
    if (isRecord(receipt) && receipt.ok === true && isRecord(receipt.value)
      && receipt.value.sourceRef === this.source) {
      if (this.selector && (!Array.isArray(args.actions) || !args.actions.length)) return;
      this.source = null;
    }
  }

  nextNotice(): string | null {
    if (this.skipCheck || this.attempts >= 3) return null;
    const path = this.revisedFiles.values().next().value;
    if (path !== undefined) {
      this.revisedFiles.delete(path);
      this.attempts++;
      return [
        "[Runtime notice] The previously captured file changed. Earlier images cannot verify this revision.",
        `If this is still the deliverable, use present_html(action="capture", path=${JSON.stringify(path)}) and evaluate the images.`,
        `Fix defects in that file and recheck. Deliver ![Preview](${path.split("/").map(encodeURIComponent).join("/")}) alone. Do not call a display tool. If blocked, report the limitation.`,
      ].join(" ");
    }
    if (!this.requested || !this.source || this.reminded === this.source) return null;
    this.reminded = this.source;
    this.attempts++;
    if (this.selector) return [
      "[Runtime notice] This requested selector preview has no matching interaction capture.",
      `Use present_html(action="capture", sourceRef="${this.source}", actions=[{"action":"key","key":"Tab"},{"action":"key","key":"ArrowRight"}], frames=3, intervalMs=100) if appropriate.`,
      "Check selection movement, label stability and centered alignment. Color changes alone do not demonstrate sliding. Respect the requested style and constraints. Fix defects, then inspect the revision. For unchanged code use [Preview](displayRef) with the exact returned ID. Report any blocker.",
    ].join(" ");
    return [
      "[Runtime notice] The complete source is now saved. This revision has no matching screenshot yet.",
      `For the requested visual deliverable use present_html with action="capture", sourceRef="${this.source}" now. For animation request 3 distinct phases. This is a capture step only. Do not deliver an old revision.`,
      "Compare the actual images to the goal. Repair concrete functional and visual defects, output a complete revised fence and check that revision.",
      "If review is unavailable, out of scope or blocked, explain the limitation. Do not repeat unchanged code or claim verification.",
    ].join(" ");
  }
}
