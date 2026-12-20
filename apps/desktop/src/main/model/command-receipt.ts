import { defaultServiceName, MAX_COMMAND_TIMEOUT_MS, type ModelMessage } from "@agent/core";
import { isRecord } from "@agent/protocol";

// Only project complete successes paired with the exact command already in history.
// Live reads, partial logs, warnings and failures need their original diagnostics.
export function compactCommandReceipt(message: ModelMessage, argsJson: string): ModelMessage {
  if (message.attachments.length > 0 || !message.content.includes('"commandId"')) return message;
  let args: unknown;
  let receipt: unknown;
  try {
    args = JSON.parse(argsJson);
    receipt = JSON.parse(message.content);
  } catch {
    return message;
  }
  if (!isRecord(args) || typeof args.command !== "string" || !isRecord(receipt)
    || receipt.ok !== true || !isRecord(receipt.value)) return message;
  const value = receipt.value;
  if (value.command !== args.command || value.mode !== "batch" || value.status !== "completed"
    || value.exitCode !== 0 || value.timedOut !== false || value.truncated !== false
    || value.error !== null || value.stderr !== "" || value.outputFiles !== undefined
    || typeof value.commandId !== "string" || typeof value.stdout !== "string"
    || value.nextStdoutOffset !== value.stdout.length || value.nextStderrOffset !== 0
    || typeof value.startedAt !== "string" || typeof value.completedAt !== "string"
    || value.durationMs !== undefined) return message;
  const durationMs = Date.parse(value.completedAt) - Date.parse(value.startedAt);
  if (!Number.isFinite(durationMs) || durationMs < 0) return message;

  // The object is a private parsed copy. Keep unfamiliar fields, paths, terminal
  // information and the full output. The source message and local log stay intact.
  if (value.serviceName === args.command || value.serviceName === defaultServiceName(args.command)) {
    delete value.serviceName;
  }
  if (value.timeoutMs === MAX_COMMAND_TIMEOUT_MS) delete value.timeoutMs;
  delete value.command;
  delete value.startedAt;
  value.durationMs = durationMs;
  for (const key of ["mode", "error", "timedOut", "truncated", "stderr", "nextStdoutOffset", "nextStderrOffset"]) {
    delete value[key];
  }
  return { ...message, content: JSON.stringify(receipt) };
}
