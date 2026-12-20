import { createHash } from "node:crypto";
import { isRecord } from "@agent/protocol";

const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

export type RequestFingerprintContext = {
  request: Record<string, unknown>;
  sourceBytes: number;
  transport?: "ws-full" | "ws-delta";
};

/** Local diagnostics only; never replay these fields to the provider. */
export type RequestFingerprint = {
  version: 2;
  bodyHash: string;
  bodyBytes: number;
  /** How the request was sent. Only provider usage indicates a prompt cache hit. */
  transport?: "http" | "ws-full" | "ws-delta";
  systemHash: string;
  toolsHash: string;
  settingsHash: string;
  messageCount: number;
  messageHashes: string[];
  /** Additive diagnostics for long histories; older saved fingerprints may omit this. */
  messagePrefixHashes?: Record<string, string>;
};

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value) ?? "null").digest("hex");
}

export function requestFingerprint(body: unknown, context?: RequestFingerprintContext): RequestFingerprint | undefined {
  // Keep large image payloads outside local diagnostics, including on delta frames.
  if (typeof body !== "string" || body.length > MAX_REQUEST_BYTES) return undefined;
  const bodyBytes = Buffer.byteLength(body);
  if (bodyBytes > MAX_REQUEST_BYTES || (context?.sourceBytes ?? 0) > MAX_REQUEST_BYTES) return undefined;
  let fields: unknown = context?.request;
  if (fields === undefined) {
    try {
      fields = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(fields)) return undefined;
  const input = fields.messages ?? fields.input;
  if (!Array.isArray(input)) return undefined;
  const messages: readonly unknown[] = input;
  const settings = Object.fromEntries([
    "model", "reasoning", "reasoning_effort", "thinking", "temperature", "top_p",
    "max_tokens", "max_completion_tokens", "max_output_tokens", "tool_choice", "parallel_tool_calls",
    "prompt_cache_key", "prompt_cache_retention", "prompt_cache_options", "service_tier",
  ].map((key) => [key, fields[key] ?? null]));
  const system = messages.filter((message: unknown) => isRecord(message)
    && (message.role === "system" || message.role === "developer")
    && (message.type === "message" || message.type === undefined));
  const tools = Array.isArray(fields.tools) ? Array.from<unknown>(fields.tools) : [];
  for (const message of messages) {
    if (isRecord(message) && message.type === "additional_tools" && Array.isArray(message.tools)) {
      const additionalTools: readonly unknown[] = message.tools;
      tools.push(...additionalTools);
    }
  }
  const messageHashes: string[] = [];
  const messagePrefixHashes: Record<string, string> = {};
  const prefix = messages.length >= 40 ? createHash("sha256") : undefined;
  const limit = prefix === undefined ? Math.min(32, messages.length) : Math.min(256, messages.length - messages.length % 8);
  for (let index = 0; index < limit; index++) {
    const serialized = JSON.stringify(messages[index]) ?? "null";
    if (index < 32) messageHashes.push(createHash("sha256").update(serialized).digest("hex"));
    prefix?.update(serialized);
    const count = index + 1;
    if (prefix !== undefined && count >= 40 && count % 8 === 0) {
      messagePrefixHashes[String(count)] = prefix.copy().digest("hex").slice(0, 32);
    }
  }
  return {
    version: 2,
    bodyHash: createHash("sha256").update(body).digest("hex"),
    bodyBytes,
    transport: context?.transport ?? "http",
    systemHash: hash([fields.system ?? fields.instructions ?? null, ...system]),
    toolsHash: hash(tools),
    settingsHash: hash(settings),
    messageCount: messages.length,
    messageHashes,
    messagePrefixHashes,
  };
}
