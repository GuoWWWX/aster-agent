import { isRecord } from "@agent/protocol";

export type WorkflowBranch = {
  label: string;
  status: "done" | "active" | "pending" | "blocked";
  detail?: string;
};
export type WorkflowStep = { title: string; detail?: string; branches?: WorkflowBranch[] };
export type Workflow = { title: string; scenarios: Array<{ label: string; steps: WorkflowStep[] }> };

function name(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 120;
}

function detail(value: unknown) {
  return value === undefined || (typeof value === "string" && value.length <= 800);
}

function validSteps(value: unknown): value is WorkflowStep[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 40 && value.every((step: unknown) => {
    if (!isRecord(step) || !name(step.title) || !detail(step.detail)) return false;
    if (step.branches === undefined) return true;
    return Array.isArray(step.branches) && step.branches.length <= 12
      && step.branches.every((branch: unknown) => isRecord(branch) && name(branch.label) && detail(branch.detail)
        && typeof branch.status === "string" && ["done", "active", "pending", "blocked"].includes(branch.status));
  });
}

// Workflow fences are inert snapshots. Invalid or oversized input stays a copyable code block.
export function parseWorkflow(source: string): Workflow | null {
  if (source.length > 64_000) return null;
  let data: unknown;
  try { data = JSON.parse(source); } catch { return null; }
  if (!isRecord(data) || !name(data.title)) return null;
  if (data.scenarios === undefined && validSteps(data.steps)) {
    return { title: data.title, scenarios: [{ label: data.title, steps: data.steps }] };
  }
  if (data.steps !== undefined || !Array.isArray(data.scenarios) || !data.scenarios.length || data.scenarios.length > 8) return null;
  const scenarios: Workflow["scenarios"] = [];
  for (const scenario of data.scenarios as unknown[]) {
    if (!isRecord(scenario) || !name(scenario.label) || !validSteps(scenario.steps)) return null;
    scenarios.push({ label: scenario.label, steps: scenario.steps });
  }
  return { title: data.title, scenarios };
}
