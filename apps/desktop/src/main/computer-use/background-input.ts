import type { ComputerUseArguments } from "@agent/protocol";

/** Validate the whole batch before authorization or dispatch. UIA focus changes the active control. */
export function requiresForegroundInput(command: ComputerUseArguments): boolean {
  if (!("windowId" in command) || command.action === "observe" || command.action === "screenshot") return false;
  const steps = command.action === "sequence" ? command.steps : [command];
  return steps.some(step => step.action !== "wait" && (step.action !== "act_element" || step.operation === "focus"));
}

/** Mutate only the parsed, private command copy, never the caller's approval payload. */
export function disablePhysicalFallback(command: ComputerUseArguments): void {
  for (const step of command.action === "sequence" ? command.steps : [command]) {
    if (step.action === "act_element") step.fallbackToClick = false;
  }
}
