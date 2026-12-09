import { isRecord } from "@agent/protocol";
import { z, type ZodType } from "zod";
import {
  normalizeArgumentsByJsonSchema,
  parseResilientJsonObject,
  suggestClosestKey,
  validateAgainstJsonSchema,
  type NormalizeToolArgumentsOptions,
} from "./tool-argument-normalizer.js";

export type ToolArgumentIssue = {
  code: string;
  message: string;
  path: Array<string | number>;
};

export type ToolActionValidationHint = {
  allowed?: readonly string[];
  example?: string;
  required: readonly string[];
};

export type ToolValidationGuidance = {
  allowedFields?: string[];
  example?: string;
  manualHint?: string;
  missingRequired?: string[];
  requiredFields?: string[];
  suggestions?: string[];
};

export type ToolValidationOptions = NormalizeToolArgumentsOptions & {
  actionHints?: Readonly<Record<string, ToolActionValidationHint>>;
  example?: string;
  manualHint?: string;
  toolName?: string;
};

const VALIDATION_GUIDANCE_SYMBOL = Symbol.for("@agent/core.toolValidationGuidance");
const cachedModelToolSchemas = new WeakMap<ZodType, Record<string, unknown>>();
const cachedInputSchemas = new WeakMap<ZodType, Record<string, unknown>>();

/** Stable boundary error for provider-produced tool arguments. */
export class ToolArgumentsError extends Error {
  public readonly code = "TOOL_ARGUMENTS_INVALID";

  public constructor(
    message: string,
    public readonly issues: readonly ToolArgumentIssue[],
  ) {
    super(message);
    this.name = "ToolArgumentsError";
  }
}

export function modelToolParameters(schema: ZodType): Record<string, unknown> {
  let parameters = cachedModelToolSchemas.get(schema);
  if (parameters === undefined) {
    parameters = { ...z.toJSONSchema(schema, { io: "input" }) };
    delete parameters.$schema;
    if (parameters.type !== "object") {
      throw new Error("Tool parameters must use an object schema.");
    }
    cachedModelToolSchemas.set(schema, parameters);
  }
  // Provider-specific schema compilation and tool definitions own their copy.
  return structuredClone(parameters);
}

function getCachedInputSchema(schema: ZodType): Record<string, unknown> {
  const existing = cachedInputSchemas.get(schema);
  if (existing !== undefined) return existing;
  let computed: Record<string, unknown>;
  try {
    const generated = { ...z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) };
    delete generated.$schema;
    computed = generated;
  } catch {
    computed = { properties: {}, type: "object" };
  }
  cachedInputSchemas.set(schema, computed);
  return computed;
}

export function extractToolValidationGuidance(reason: unknown): ToolValidationGuidance | undefined {
  if (reason === null || typeof reason !== "object") return undefined;
  const attached = (reason as Record<PropertyKey, unknown>)[VALIDATION_GUIDANCE_SYMBOL];
  return isRecord(attached) ? attached : undefined;
}

function attachGuidance(error: unknown, guidance: ToolValidationGuidance | undefined): void {
  if (guidance === undefined || error === null || typeof error !== "object") return;
  const hasContent = (guidance.missingRequired?.length ?? 0) > 0
    || (guidance.suggestions?.length ?? 0) > 0
    || (guidance.requiredFields?.length ?? 0) > 0
    || guidance.example !== undefined
    || guidance.manualHint !== undefined;
  if (!hasContent) return;
  Object.defineProperty(error, VALIDATION_GUIDANCE_SYMBOL, {
    configurable: true,
    enumerable: false,
    value: guidance,
  });
}

function collectGuidance(
  error: unknown,
  parsedInput: Record<string, unknown> | null,
  jsonSchema: Record<string, unknown>,
  options?: ToolValidationOptions,
): ToolValidationGuidance | undefined {
  const issues = isRecord(error) && Array.isArray(error.issues)
    ? error.issues.filter((item): item is Record<string, unknown> => isRecord(item))
    : [];
  const action = typeof parsedInput?.action === "string" ? parsedInput.action : undefined;
  const actionHint = action !== undefined ? options?.actionHints?.[action] : undefined;
  const rootProps = isRecord(jsonSchema.properties) ? jsonSchema.properties : null;
  const unionBranches = Array.isArray(jsonSchema.anyOf)
    ? jsonSchema.anyOf
    : Array.isArray(jsonSchema.oneOf)
      ? jsonSchema.oneOf
      : [];
  const validKeySet = new Set<string>(rootProps !== null ? Object.keys(rootProps) : []);
  if (validKeySet.size === 0) {
    for (const branch of unionBranches) {
      if (isRecord(branch) && isRecord(branch.properties)) {
        for (const k of Object.keys(branch.properties)) validKeySet.add(k);
      }
    }
  }
  const validKeys = [...validKeySet];

  const missingRequired: string[] = [];
  const suggestions: string[] = [];
  for (const issue of issues) {
    const pathParts = Array.isArray(issue.path) ? issue.path : [];
    const firstKey = typeof pathParts[0] === "string" ? pathParts[0] : undefined;
    if (issue.code === "invalid_type" && firstKey !== undefined) {
      if (parsedInput === null || parsedInput[firstKey] === undefined) {
        if (!missingRequired.includes(firstKey)) missingRequired.push(firstKey);
      }
    }
    if (issue.code === "unrecognized_keys" && Array.isArray(issue.keys)) {
      const candidateKeys = actionHint?.allowed ?? validKeys;
      for (const badKey of issue.keys) {
        if (typeof badKey !== "string") continue;
        const close = suggestClosestKey(badKey, candidateKeys);
        suggestions.push(
          close !== null
            ? `未知参数 "${badKey}"，是否应为 "${close}"？`
            : `当前不允许参数 "${badKey}"。`,
        );
      }
    }
    if (issue.code === "unrecognized_keys" && typeof issue.message === "string" && !Array.isArray(issue.keys)) {
      const match = /Unrecognized key\(s\):\s*(.+?)\.?$/u.exec(issue.message);
      if (match?.[1] !== undefined) {
        const candidateKeys = actionHint?.allowed ?? validKeys;
        for (const badKey of match[1].split(",").map((item) => item.trim()).filter(Boolean)) {
          const close = suggestClosestKey(badKey, candidateKeys);
          suggestions.push(
            close !== null
              ? `未知参数 "${badKey}"，是否应为 "${close}"？`
              : `当前不允许参数 "${badKey}"。`,
          );
        }
      }
    }
  }

  const schemaRequired = Array.isArray(jsonSchema.required)
    ? jsonSchema.required.filter((item): item is string => typeof item === "string")
    : [];
  const requiredFields = actionHint !== undefined ? [...actionHint.required] : schemaRequired;
  const example = actionHint?.example ?? options?.example;
  const manualHint = options?.manualHint ?? (
    options?.toolName === undefined
      ? undefined
      : action !== undefined
        ? `不确定用法可调用 get_tool_manual({ toolName: "${options.toolName}", action: "${action}" })`
        : `不确定用法可调用 get_tool_manual({ toolName: "${options.toolName}" })`
  );

  return {
    ...(actionHint?.allowed === undefined ? {} : { allowedFields: [...actionHint.allowed] }),
    ...(example === undefined ? {} : { example }),
    ...(manualHint === undefined ? {} : { manualHint }),
    ...(missingRequired.length === 0 ? {} : { missingRequired }),
    ...(requiredFields.length === 0 ? {} : { requiredFields }),
    ...(suggestions.length === 0 ? {} : { suggestions }),
  };
}

export function parseToolArguments(value: string): Record<string, unknown> {
  return parseResilientJsonObject(value);
}

/**
 * Normalizes dirty model JSON (fences, trailing commas, aliases, stringified primitives/arrays,
 * optional nulls) against the schema before Zod validation, attaching structured guidance on failure.
 */
export function parseValidatedToolArguments<TSchema extends ZodType>(
  schema: TSchema,
  rawArguments: string,
  options?: ToolValidationOptions,
): z.output<TSchema> {
  const jsonSchema = getCachedInputSchema(schema);
  let rawObject: Record<string, unknown> | null = null;
  let normalizedObject: Record<string, unknown> | null = null;
  try {
    rawObject = parseResilientJsonObject(rawArguments);
    normalizedObject = normalizeArgumentsByJsonSchema(rawObject, jsonSchema, options);
    return schema.parse(normalizedObject);
  } catch (error) {
    attachGuidance(error, collectGuidance(error, normalizedObject ?? rawObject, jsonSchema, options));
    throw error;
  }
}

/** Normalizes and validates raw arguments for JSON-Schema-based tools (code plugins & MCP). */
export function parseAndValidateJsonSchemaArguments(
  schema: Record<string, unknown>,
  rawArguments: string,
  options?: ToolValidationOptions,
): Record<string, unknown> {
  let rawObject: Record<string, unknown> | null = null;
  let normalizedObject: Record<string, unknown> | null = null;
  try {
    rawObject = parseResilientJsonObject(rawArguments);
    normalizedObject = normalizeArgumentsByJsonSchema(rawObject, schema, options);
    const issues = validateAgainstJsonSchema(normalizedObject, schema);
    if (issues.length > 0) {
      throw new ToolArgumentsError(
        issues[0]?.message ?? "Tool arguments failed JSON Schema validation.",
        issues,
      );
    }
    return normalizedObject;
  } catch (error) {
    attachGuidance(error, collectGuidance(error, normalizedObject ?? rawObject, schema, options));
    throw error;
  }
}
