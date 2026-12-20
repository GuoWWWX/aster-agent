import { isRecord } from "@agent/protocol";
import { ToolArgumentsError, type ToolArgumentIssue } from "./tool-arguments.js";

export const DEFAULT_SAFE_ALIASES: Readonly<Record<string, string>> = {
  browserId: "browserId",
  browser_id: "browserId",
  cmd: "command",
  command_id: "commandId",
  element_id: "elementId",
  end_line: "endLine",
  filePath: "path",
  file_path: "path",
  filepath: "path",
  line_count: "lineCount",
  max_results: "maxResults",
  new_string: "newText",
  new_text: "newText",
  old_string: "oldText",
  old_text: "oldText",
  server_id: "serverId",
  skill_id: "skillId",
  start_line: "startLine",
  terminal_id: "terminalId",
  tool_name: "toolName",
  window_id: "windowId",
};

export type NormalizeToolArgumentsOptions = {
  aliases?: Readonly<Record<string, string>>;
  relativePathFields?: readonly string[];
};

function stripMarkdownJsonFence(value: string): string {
  const trimmed = value.trim();
  const blockMatch = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n?```\s*$/iu.exec(trimmed);
  if (blockMatch?.[1] !== undefined) return blockMatch[1].trim();
  const inlineMatch = /^```(?:json)?\s*([\s\S]*?)```\s*$/iu.exec(trimmed);
  if (inlineMatch?.[1] !== undefined) return inlineMatch[1].trim();
  return trimmed;
}

function stripTrailingCommasOutsideStrings(value: string): string {
  let result = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index]!;
    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === ",") {
      let lookahead = index + 1;
      while (lookahead < value.length && /\s/u.test(value[lookahead]!)) {
        lookahead += 1;
      }
      const next = value[lookahead];
      if (next === "}" || next === "]") continue;
    }
    result += ch;
  }
  return result;
}

function repairLooseJsonObject(value: string): string | null {
  if (!value.trimStart().startsWith("{")) return null;
  let out = "";
  let index = 0;
  while (index < value.length) {
    const ch = value[index]!;
    if (ch === "\"") {
      out += ch;
      index += 1;
      while (index < value.length) {
        const inner = value[index]!;
        out += inner;
        index += 1;
        if (inner === "\\" && index < value.length) {
          out += value[index]!;
          index += 1;
          continue;
        }
        if (inner === "\"") break;
      }
      continue;
    }
    if (ch === "'") {
      out += "\"";
      index += 1;
      while (index < value.length) {
        const inner = value[index]!;
        index += 1;
        if (inner === "'") break;
        if (inner === "\\" && index < value.length) {
          const esc = value[index]!;
          index += 1;
          if (esc === "'") out += "'";
          else if (esc === "\"") out += "\\\"";
          else if ("\\nrtbfu/".includes(esc)) out += `\\${esc}`;
          else out += `\\\\${esc}`;
          continue;
        }
        if (inner === "\"") out += "\\\"";
        else if (inner === "\n") out += "\\n";
        else if (inner === "\r") out += "\\r";
        else if (inner === "\t") out += "\\t";
        else out += inner;
      }
      out += "\"";
      continue;
    }
    if (ch === ",") {
      let lookahead = index + 1;
      while (lookahead < value.length && /\s/u.test(value[lookahead]!)) lookahead += 1;
      const next = value[lookahead];
      if (next === "}" || next === "]") {
        index += 1;
        continue;
      }
      out += ch;
      index += 1;
      continue;
    }
    if (/[A-Za-z_$]/u.test(ch)) {
      let end = index + 1;
      while (end < value.length && /[A-Za-z0-9_$-]/u.test(value[end]!)) end += 1;
      const ident = value.slice(index, end);
      let lookahead = end;
      while (lookahead < value.length && /\s/u.test(value[lookahead]!)) lookahead += 1;
      if (value[lookahead] === ":") {
        out += JSON.stringify(ident);
      } else if (ident === "True") {
        out += "true";
      } else if (ident === "False") {
        out += "false";
      } else if (ident === "None") {
        out += "null";
      } else {
        out += ident;
      }
      index = end;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

function tryParseJson(value: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(value) };
  } catch {
    const cleaned = stripTrailingCommasOutsideStrings(value);
    if (cleaned !== value) {
      try {
        return { ok: true, value: JSON.parse(cleaned) };
      } catch {
        // Fall through to loose single-quote / unquoted-key repair.
      }
    }
    const repaired = repairLooseJsonObject(value);
    if (repaired !== null) {
      try {
        return { ok: true, value: JSON.parse(repaired) };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  }
}

/** Parses model-produced JSON arguments tolerating Markdown fences and trailing commas. */
export function parseResilientJsonObject(value: string): Record<string, unknown> {
  const normalized = stripMarkdownJsonFence(value);
  if (normalized.length === 0) return {};
  const parsed = tryParseJson(normalized);
  if (!parsed.ok) {
    throw new ToolArgumentsError("Tool arguments are not valid JSON.", [{
      code: "invalid_json",
      message: "Tool arguments must be valid JSON.",
      path: [],
    }]);
  }
  if (!isRecord(parsed.value)) {
    throw new ToolArgumentsError("Tool arguments must be a JSON object.", [{
      code: "invalid_type",
      message: "Tool arguments must be a JSON object.",
      path: [],
    }]);
  }
  return parsed.value;
}

function resolveSchemaRef(
  node: Record<string, unknown>,
  root: Record<string, unknown>,
  seen = new Set<string>(),
): Record<string, unknown> {
  const ref = node.$ref;
  if (typeof ref !== "string" || seen.has(ref)) return node;
  const defsMatch = /^#\/(?:\$defs|definitions)\/(.+)$/u.exec(ref);
  if (defsMatch?.[1] === undefined) return node;
  const defs = isRecord(root.$defs) ? root.$defs : isRecord(root.definitions) ? root.definitions : null;
  if (defs === null || !isRecord(defs[defsMatch[1]])) return node;
  seen.add(ref);
  const resolved = resolveSchemaRef(defs[defsMatch[1]] as Record<string, unknown>, root, seen);
  const rest = { ...node };
  delete rest.$ref;
  return { ...resolved, ...rest };
}

function collectBranches(node: Record<string, unknown>, root: Record<string, unknown>): Record<string, unknown>[] {
  const resolved = resolveSchemaRef(node, root);
  const unions = Array.isArray(resolved.anyOf)
    ? resolved.anyOf
    : Array.isArray(resolved.oneOf)
      ? resolved.oneOf
      : null;
  if (unions === null) return [resolved];
  return unions.flatMap((entry) => (isRecord(entry) ? collectBranches(entry, root) : []));
}

function schemaAllowsNull(node: Record<string, unknown>, root: Record<string, unknown>): boolean {
  if (node.nullable === true) return true;
  return collectBranches(node, root).some((branch) => branch.type === "null");
}

function expectedPrimitiveTypes(node: Record<string, unknown>, root: Record<string, unknown>): Set<string> {
  const types = new Set<string>();
  for (const branch of collectBranches(node, root)) {
    if (typeof branch.type === "string" && branch.type !== "null") {
      types.add(branch.type);
    } else if (Array.isArray(branch.type)) {
      for (const entry of branch.type) {
        if (typeof entry === "string" && entry !== "null") types.add(entry);
      }
    }
  }
  return types;
}

function enumStringValues(node: Record<string, unknown>, root: Record<string, unknown>): string[] {
  const values: string[] = [];
  for (const branch of collectBranches(node, root)) {
    if (Array.isArray(branch.enum)) {
      for (const item of branch.enum) {
        if (typeof item === "string") values.push(item);
      }
    }
    if (typeof branch.const === "string") values.push(branch.const);
  }
  return values;
}

function looksLikeRelativePathField(
  key: string,
  node: Record<string, unknown>,
  options?: NormalizeToolArgumentsOptions,
): boolean {
  if (options?.relativePathFields?.includes(key)) return true;
  const description = typeof node.description === "string" ? node.description : "";
  return /(?:project-relative|workspace-relative|posix)/iu.test(description)
    && !/\babsolute\b/iu.test(description);
}

function normalizeRelativePosixPath(value: string): string {
  const trimmed = value.trim();
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/u.test(trimmed)) return value;
  const slashed = trimmed.replaceAll("\\", "/");
  if (slashed === "./") return ".";
  return slashed.startsWith("./") ? slashed.slice(2) : slashed;
}

function normalizeValueForSchema(
  key: string,
  value: unknown,
  node: Record<string, unknown>,
  root: Record<string, unknown>,
  options?: NormalizeToolArgumentsOptions,
): unknown {
  const resolved = resolveSchemaRef(node, root);
  const types = expectedPrimitiveTypes(resolved, root);
  let next = value;

  if (typeof next === "string" && (types.has("array") || types.has("object"))) {
    const trimmed = next.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const unwrapped = tryParseJson(trimmed);
      if (
        unwrapped.ok
        && ((types.has("array") && Array.isArray(unwrapped.value))
          || (types.has("object") && isRecord(unwrapped.value)))
      ) {
        next = unwrapped.value;
      }
    }
  }

  if (typeof next === "string" && (types.has("number") || types.has("integer")) && !types.has("string")) {
    const trimmed = next.trim();
    if (/^-?\d+(?:\.\d+)?$/u.test(trimmed)) {
      const parsedNumber = Number(trimmed);
      if (Number.isFinite(parsedNumber) && (!types.has("integer") || types.has("number") || Number.isInteger(parsedNumber))) {
        next = parsedNumber;
      }
    }
  } else if (typeof next === "string" && types.has("boolean") && !types.has("string")) {
    const lower = next.trim().toLowerCase();
    if (lower === "true") next = true;
    else if (lower === "false") next = false;
  } else if ((typeof next === "number" || typeof next === "boolean") && types.has("string") && !types.has("number") && !types.has("integer") && !types.has("boolean")) {
    next = String(next);
  }

  if (typeof next === "string") {
    const enumValues = enumStringValues(resolved, root);
    if (enumValues.length > 0 && !enumValues.includes(next)) {
      const lowered = next.trim().toLowerCase();
      const matched = enumValues.find((candidate) => candidate.toLowerCase() === lowered);
      if (matched !== undefined) next = matched;
    } else if (looksLikeRelativePathField(key, resolved, options)) {
      next = normalizeRelativePosixPath(next);
    }
  }

  if (isRecord(next) && types.has("object")) {
    const objectBranch = collectBranches(resolved, root).find((branch) => isRecord(branch.properties)) ?? resolved;
    return normalizeObjectWithRoot(next, objectBranch, root, options);
  }

  if (Array.isArray(next) && types.has("array")) {
    const arrayBranch = collectBranches(resolved, root).find((branch) => isRecord(branch.items)) ?? resolved;
    if (isRecord(arrayBranch.items)) {
      const itemSchema = arrayBranch.items;
      return next.map((item) => normalizeValueForSchema(key, item, itemSchema, root, options));
    }
  }

  return next;
}

function selectMatchingUnionBranch(
  raw: Record<string, unknown>,
  node: Record<string, unknown>,
  root: Record<string, unknown>,
): Record<string, unknown> | null {
  const objectBranches = collectBranches(node, root).filter((branch) => isRecord(branch.properties));
  if (objectBranches.length === 0) return null;
  let bestBranch: Record<string, unknown> | null = null;
  let bestScore = -1;
  for (const branch of objectBranches) {
    const props = branch.properties as Record<string, unknown>;
    let literalMismatch = false;
    let literalMatches = 0;
    let keyOverlap = 0;
    for (const [key, propNode] of Object.entries(props)) {
      if (!isRecord(propNode)) continue;
      const expected = propNode.const !== undefined
        ? [propNode.const]
        : Array.isArray(propNode.enum) && propNode.enum.length === 1
          ? propNode.enum
          : null;
      if (expected !== null && Object.hasOwn(raw, key)) {
        if (raw[key] === expected[0]) literalMatches += 1;
        else literalMismatch = true;
      }
      if (Object.hasOwn(raw, key)) keyOverlap += 1;
    }
    if (literalMismatch) continue;
    const score = literalMatches * 100 + keyOverlap;
    if (score > bestScore) {
      bestScore = score;
      bestBranch = branch;
    }
  }
  return bestBranch;
}

function normalizeObjectWithRoot(
  raw: Record<string, unknown>,
  schema: Record<string, unknown>,
  root: Record<string, unknown>,
  options?: NormalizeToolArgumentsOptions,
): Record<string, unknown> {
  const resolved = resolveSchemaRef(schema, root);
  const properties = isRecord(resolved.properties) ? resolved.properties : null;
  if (properties === null) {
    const branch = selectMatchingUnionBranch(raw, resolved, root);
    return branch === null ? { ...raw } : normalizeObjectWithRoot(raw, branch, root, options);
  }

  const aliases: Record<string, string> = {
    ...DEFAULT_SAFE_ALIASES,
    ...(options?.aliases ?? {}),
  };
  const remapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(properties, key)) {
      const canonical = aliases[key];
      if (canonical !== undefined && Object.hasOwn(properties, canonical) && !Object.hasOwn(raw, canonical) && !Object.hasOwn(remapped, canonical)) {
        remapped[canonical] = value;
        continue;
      }
    }
    remapped[key] = value;
  }

  const output: Record<string, unknown> = {};
  const rejectUnknown = resolved.additionalProperties === false;
  for (const [key, value] of Object.entries(remapped)) {
    const propSchema = properties[key];
    if (!isRecord(propSchema)) {
      if (value === undefined) continue;
      if (rejectUnknown && value === null) continue;
      output[key] = value;
      continue;
    }
    if (value === undefined) continue;
    if (value === null && !schemaAllowsNull(propSchema, root)) continue;
    output[key] = normalizeValueForSchema(key, value, propSchema, root, options);
  }
  return output;
}

/** Applies deterministic, reversible parameter cleanup guided by target JSON Schema. */
export function normalizeArgumentsByJsonSchema(
  raw: Record<string, unknown>,
  schema: Record<string, unknown>,
  options?: NormalizeToolArgumentsOptions,
): Record<string, unknown> {
  return normalizeObjectWithRoot(raw, schema, schema, options);
}

function levenshtein(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  const dp = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1) dp[i]![0] = i;
  for (let j = 0; j < cols; j += 1) dp[0]![j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[left.length]![right.length]!;
}

/** Suggests the closest expected field name for an unknown key or missing filename. */
export function suggestClosestKey(unknownKey: string, validKeys: readonly string[]): string | null {
  const normalizedTarget = unknownKey.trim().toLowerCase().replace(/[_-]/gu, "");
  if (normalizedTarget.length === 0 || validKeys.length === 0) return null;
  for (const candidate of validKeys) {
    if (candidate.trim().toLowerCase().replace(/[_-]/gu, "") === normalizedTarget) return candidate;
  }
  let bestKey: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  const maxDistance = Math.max(2, Math.floor(unknownKey.length * 0.45));
  for (const candidate of validKeys) {
    const distance = levenshtein(unknownKey.toLowerCase(), candidate.toLowerCase());
    if (distance <= maxDistance && distance < bestDistance) {
      bestDistance = distance;
      bestKey = candidate;
    }
  }
  return bestKey;
}

function matchesJsonType(value: unknown, expected: string): boolean {
  if (expected === "null") return value === null;
  if (expected === "string") return typeof value === "string";
  if (expected === "boolean") return typeof value === "boolean";
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return isRecord(value);
  return true;
}

function validateNode(
  value: unknown,
  node: Record<string, unknown>,
  root: Record<string, unknown>,
  currentPath: Array<string | number>,
  issues: ToolArgumentIssue[],
): void {
  if (issues.length >= 8) return;
  const resolved = resolveSchemaRef(node, root);
  const unions = Array.isArray(resolved.anyOf)
    ? resolved.anyOf
    : Array.isArray(resolved.oneOf)
      ? resolved.oneOf
      : null;
  if (unions !== null) {
    const passed = unions.some((branch) => {
      if (!isRecord(branch)) return false;
      const probe: ToolArgumentIssue[] = [];
      validateNode(value, branch, root, currentPath, probe);
      return probe.length === 0;
    });
    if (!passed) {
      issues.push({ code: "invalid_union", message: "Value does not match any allowed schema variant.", path: currentPath });
    }
    return;
  }

  const expectedTypes = typeof resolved.type === "string"
    ? [resolved.type]
    : Array.isArray(resolved.type)
      ? resolved.type.filter((item): item is string => typeof item === "string")
      : [];
  if (expectedTypes.length > 0 && !expectedTypes.some((typeName) => matchesJsonType(value, typeName))) {
    issues.push({
      code: "invalid_type",
      message: `Expected ${expectedTypes.join(" | ")}, received ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value}.`,
      path: currentPath,
    });
    return;
  }

  if (Array.isArray(resolved.enum) && !resolved.enum.some((entry) => entry === value)) {
    issues.push({
      code: "invalid_enum_value",
      message: `Expected one of: ${resolved.enum.map((item) => JSON.stringify(item)).slice(0, 12).join(", ")}.`,
      path: currentPath,
    });
    return;
  }

  if (resolved.const !== undefined && value !== resolved.const) {
    issues.push({ code: "invalid_literal", message: `Expected literal ${JSON.stringify(resolved.const)}.`, path: currentPath });
    return;
  }

  if (typeof value === "string") {
    if (typeof resolved.minLength === "number" && value.length < resolved.minLength) {
      issues.push({ code: "too_small", message: `String length must be >= ${resolved.minLength}.`, path: currentPath });
    }
    if (typeof resolved.maxLength === "number" && value.length > resolved.maxLength) {
      issues.push({ code: "too_big", message: `String length must be <= ${resolved.maxLength}.`, path: currentPath });
    }
  }

  if (typeof value === "number") {
    if (typeof resolved.minimum === "number" && value < resolved.minimum) {
      issues.push({ code: "too_small", message: `Number must be >= ${resolved.minimum}.`, path: currentPath });
    }
    if (typeof resolved.maximum === "number" && value > resolved.maximum) {
      issues.push({ code: "too_big", message: `Number must be <= ${resolved.maximum}.`, path: currentPath });
    }
  }

  if (Array.isArray(value)) {
    if (typeof resolved.minItems === "number" && value.length < resolved.minItems) {
      issues.push({ code: "too_small", message: `Array must contain at least ${resolved.minItems} item(s).`, path: currentPath });
    }
    if (typeof resolved.maxItems === "number" && value.length > resolved.maxItems) {
      issues.push({ code: "too_big", message: `Array must contain at most ${resolved.maxItems} item(s).`, path: currentPath });
    }
    if (isRecord(resolved.items)) {
      const itemSchema = resolved.items;
      for (const [index, entry] of value.entries()) {
        if (issues.length >= 8) break;
        validateNode(entry, itemSchema, root, [...currentPath, index], issues);
      }
    }
  }

  if (isRecord(value)) {
    const required = Array.isArray(resolved.required)
      ? resolved.required.filter((item): item is string => typeof item === "string")
      : [];
    for (const key of required) {
      if (value[key] === undefined) {
        issues.push({ code: "invalid_type", message: "Required field is missing.", path: [...currentPath, key] });
      }
    }
    const properties = isRecord(resolved.properties) ? resolved.properties : null;
    if (properties !== null) {
      if (resolved.additionalProperties === false) {
        const unexpected = Object.keys(value).filter((key) => !Object.hasOwn(properties, key));
        if (unexpected.length > 0) {
          issues.push({ code: "unrecognized_keys", message: `Unrecognized key(s): ${unexpected.join(", ")}.`, path: currentPath });
        }
      }
      for (const [key, propValue] of Object.entries(value)) {
        if (propValue === undefined) continue;
        const propSchema = properties[key];
        if (isRecord(propSchema)) {
          validateNode(propValue, propSchema, root, [...currentPath, key], issues);
        }
      }
    }
  }
}

/** Validates raw plugin or MCP tool arguments against an arbitrary JSON Schema subset. */
export function validateAgainstJsonSchema(
  value: unknown,
  schema: Record<string, unknown>,
): ToolArgumentIssue[] {
  const issues: ToolArgumentIssue[] = [];
  validateNode(value, schema, schema, [], issues);
  return issues;
}
