import type { ModelToolCall } from "@agent/core";

/** Piggyback on an existing model turn, never schedule an extra call or
 * generate visible progress text on the model's behalf. */
export class RuntimeProgress {
  private quietBatches = 0;
  private started = false;

  afterBatch(calls: readonly ModelToolCall[], content: string, changedStep: boolean, successful: boolean): string | null {
    const preparing = calls.some(call => call.name === "load_skill" || call.name === "activate_toolkit");
    if (!this.started && preparing && !calls.some(call => call.name === "update_task_list")) {
      this.started = true;
      const plan = content.trim() ? "" : "Briefly state the plan and verification in visible text alongside your next action. ";
      return "[Progress reminder] " + plan
        + "If the user wants a checklist or this requires multiple stages such as building and testing a deliverable, call update_task_list now, before implementation. Use short concrete steps including verification. Skip for simple work, opt-outs, or if already tracking it.";
    }
    if (content.trim()) {
      this.started = true;
      this.quietBatches = 0;
      return null;
    }
    this.quietBatches++;
    const opening = !this.started && (calls.some(call => call.name === "update_task_list") || this.quietBatches >= 2);
    const milestone = changedStep || this.quietBatches >= 4 || (!successful && this.quietBatches >= 2);
    if (!opening && !milestone) return null;
    this.started = true;
    this.quietBatches = 0;
    return "[Progress reminder] If substantial work continues and the user permits updates, "
      + (opening ? "briefly state the plan and how you will verify it; for complex work start update_task_list if needed and permitted" : "briefly summarize the concrete result or obstacle and the next step")
      + " in visible assistant text alongside the next action. If finished, answer directly.";
  }
}
