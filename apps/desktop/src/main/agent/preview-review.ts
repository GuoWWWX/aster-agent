import { parseResilientJsonObject, type ModelToolCall } from "@agent/core";
import { isRecord, resolveMessageCodeBlock } from "@agent/protocol";
import type { ToolExecutionResult } from "../tools/project-tool-registry.js";

// Local to a single user request. An older skill or a fenced example by
// itself must never start a new tool run. Only the model can choose a tool.
export class PreviewReview {
  private requested = false;
  private source: string | null = null;
  private reminded: string | null = null;
  private attempts = 0;
  private readonly capturedFiles = new Set<string>();
  private readonly revisedFiles = new Set<string>();

  observeReply(messageId: string, content: string): void {
    if (!content.includes("```") && !content.includes("~~~")) return;
    const block = resolveMessageCodeBlock([{ id: messageId, role: "assistant", status: "completed", content }], "latest");
    if (block) this.source = block.sourceRef;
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
      && receipt.value.sourceRef === this.source) this.source = null;
  }

  nextNotice(): string | null {
    if (this.attempts >= 3) return null;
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
    return [
      "[Runtime notice] The complete source is now saved. This revision has no matching screenshot yet.",
      `For the requested visual deliverable use present_html with action="capture", sourceRef="${this.source}" now. For animation request 3 distinct phases. This is a capture step only. Do not deliver an old revision.`,
      "Compare the actual images to the goal. Repair concrete functional and visual defects, output a complete revised fence and check that revision.",
      "If review is unavailable, out of scope or blocked, explain the limitation. Do not repeat unchanged code or claim verification.",
    ].join(" ");
  }
}
