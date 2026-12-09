import { isRecord, type ModelApiFormat } from "@agent/protocol";
import type { ModelToolDefinition } from "./model-contracts.js";

function cloneJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJsonValue);
  if (isRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = cloneJsonValue(entry);
    }
    return copy;
  }
  return value;
}

function isNullSchema(value: unknown): boolean {
  return isRecord(value) && value.type === "null";
}

function compileNode(
  node: unknown,
  defs: Record<string, unknown>,
  apiFormat: ModelApiFormat,
  activeRefs: Set<string>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => compileNode(item, defs, apiFormat, activeRefs));
  }
  if (!isRecord(node)) return node;

  const ref = node.$ref;
  if (typeof ref === "string") {
    const match = /^#\/(?:\$defs|definitions)\/(.+)$/u.exec(ref);
    const refName = match?.[1];
    if (refName !== undefined && !activeRefs.has(refName) && isRecord(defs[refName])) {
      activeRefs.add(refName);
      const siblingProps = { ...node };
      delete siblingProps.$ref;
      const resolvedDef = defs[refName];
      const expanded = compileNode(
        { ...(isRecord(resolvedDef) ? resolvedDef : {}), ...siblingProps },
        defs,
        apiFormat,
        activeRefs,
      );
      activeRefs.delete(refName);
      return expanded;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema" || key === "$defs" || key === "definitions") continue;
    if (apiFormat === "google-gemini") {
      if (key === "additionalProperties" || key === "propertyNames") continue;
      if (key === "const") {
        out.enum = [cloneJsonValue(value)];
        continue;
      }
    }
    out[key] = compileNode(value, defs, apiFormat, activeRefs);
  }

  if (apiFormat === "google-gemini" && Array.isArray(out.anyOf) && out.anyOf.length === 2) {
    const nonNull = out.anyOf.filter((branch) => !isNullSchema(branch));
    if (nonNull.length === 1 && isRecord(nonNull[0])) {
      const envelope = { ...out };
      delete envelope.anyOf;
      return { ...nonNull[0], ...envelope, nullable: true };
    }
  }

  return out;
}

/**
 * Compiles a tool's provider-neutral JSON Schema into a representation safe for
 * the target model API format (inlining local `$defs` and stripping Gemini-unsafe keywords).
 */
export function compileToolSchemaForProvider(
  definition: ModelToolDefinition,
  apiFormat: ModelApiFormat,
): ModelToolDefinition {
  const rawParams = definition.parameters;
  const defs = {
    ...(isRecord(rawParams.definitions) ? rawParams.definitions : {}),
    ...(isRecord(rawParams.$defs) ? rawParams.$defs : {}),
  };
  const compiled = compileNode(rawParams, defs, apiFormat, new Set<string>());
  return {
    description: definition.description,
    name: definition.name,
    parameters: isRecord(compiled) ? compiled : { type: "object", properties: {} },
  };
}
