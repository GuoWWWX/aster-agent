import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toolErrorContent } from "../errors/tool-error.js";
import {
  normalizeArgumentsByJsonSchema,
  parseResilientJsonObject,
  suggestClosestKey,
} from "./tool-argument-normalizer.js";
import {
  parseAndValidateJsonSchemaArguments,
  parseValidatedToolArguments,
  ToolArgumentsError,
} from "./tool-arguments.js";

describe("tool-argument-normalizer", () => {
  it("strips markdown code fences and trailing commas outside strings", () => {
    expect(parseResilientJsonObject('```json\n{"path":"src/index.ts","note":"a, }",}\n```')).toEqual({
      path: "src/index.ts",
      note: "a, }",
    });
    expect(parseResilientJsonObject('```{"a":[1,2,],}```')).toEqual({ a: [1, 2] });
  });

  it("normalizes aliases, null optionals, stringified primitives/arrays, enums, and relative paths without corrupting absolute Windows paths", () => {
    const schema = z.object({
      action: z.enum(["observe", "click", "read"]),
      path: z.string().describe("Project-relative POSIX path"),
      startLine: z.number().int().min(1).default(1),
      dryRun: z.boolean().default(false),
      windowId: z.string(),
      items: z.array(z.object({ x: z.number().int() }).strict()).optional(),
      note: z.string().optional(),
    }).strict();

    const parsed = parseValidatedToolArguments(schema, JSON.stringify({
      action: " OBSERVE ",
      file_path: ".\\apps\\desktop\\index.ts",
      start_line: "15",
      dryRun: "true",
      windowId: 36768616,
      items: '[{"x":"42"}]',
      note: null,
      bogusNullKey: null,
    }));

    expect(parsed).toEqual({
      action: "observe",
      path: "apps/desktop/index.ts",
      startLine: 15,
      dryRun: true,
      windowId: "36768616",
      items: [{ x: 42 }],
    });

    const absSchema = {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", description: "Absolute file path outside workspace" },
      },
    };
    expect(normalizeArgumentsByJsonSchema({ path: "C:\\Windows\\win.ini" }, absSchema)).toEqual({
      path: "C:\\Windows\\win.ini",
    });
  });

  it("rejects non-null unknown control keys and emits spelling suggestions and action hints", () => {
    const schema = z.object({
      action: z.enum(["observe", "click"]),
      windowId: z.string().optional(),
      elementId: z.string().optional(),
    }).strict().superRefine((value, ctx) => {
      if (value.action === "observe" && value.windowId === undefined) {
        ctx.addIssue({ code: "custom", message: "windowId required", path: ["windowId"] });
      }
    });

    let caught: unknown;
    try {
      parseValidatedToolArguments(schema, JSON.stringify({ action: "observe", durationMs: 300, windwId: "123" }), {
        toolName: "browser_control",
        actionHints: {
          observe: {
            required: ["action", "windowId"],
            allowed: ["action", "windowId"],
            example: '{"action":"observe","windowId":"123"}',
          },
        },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(z.ZodError);
    const payload = JSON.parse(toolErrorContent(caught, "tool:browser_control")) as {
      ok: boolean;
      agentError: { code: string };
      guidance?: {
        suggestions?: string[];
        requiredFields?: string[];
        example?: string;
        manualHint?: string;
      };
    };
    expect(payload.ok).toBe(false);
    expect(payload.agentError.code).toBe("VALIDATION_FAILED");
    expect(payload.guidance?.requiredFields).toEqual(["action", "windowId"]);
    expect(payload.guidance?.example).toBe('{"action":"observe","windowId":"123"}');
    expect(payload.guidance?.suggestions).toContain('未知参数 "windwId"，是否应为 "windowId"？');
    expect(payload.guidance?.suggestions).toContain('当前不允许参数 "durationMs"。');
    expect(payload.guidance?.manualHint).toContain('get_tool_manual');
  });

  it("validates external plugin / MCP JSON Schemas deterministically", () => {
    const pluginSchema = {
      type: "object",
      additionalProperties: false,
      required: ["query", "limit"],
      properties: {
        query: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    };

    expect(parseAndValidateJsonSchemaArguments(pluginSchema, '{"query":"react","limit":"10"}')).toEqual({
      query: "react",
      limit: 10,
    });

    expect(() => parseAndValidateJsonSchemaArguments(pluginSchema, '{"limit":99}', { toolName: "demo_plugin" }))
      .toThrow(ToolArgumentsError);
  });

  it("repairs Python-style single-quoted dicts, unquoted keys, and discriminated unions", () => {
    expect(parseResilientJsonObject("{'action':'start','text':\"it's fine\",'flag':True,'empty':None,}")).toEqual({
      action: "start",
      empty: null,
      flag: true,
      text: "it's fine",
    });
    expect(parseResilientJsonObject("{file_path: 'src/app.ts', line_count: '10'}")).toEqual({
      file_path: "src/app.ts",
      line_count: "10",
    });

    const unionSchema = z.discriminatedUnion("action", [
      z.object({ action: z.literal("start") }).strict(),
      z.object({ action: z.literal("click"), windowId: z.string(), x: z.number().int(), y: z.number().int() }).strict(),
    ]);
    expect(parseValidatedToolArguments(unionSchema, "{'action':'click','window_id':123,'x':'45','y':'90'}")).toEqual({
      action: "click",
      windowId: "123",
      x: 45,
      y: 90,
    });
  });

  it("suggests closest keys using snake/camel equivalence and edit distance", () => {
    expect(suggestClosestKey("startline", ["path", "startLine", "endLine"])).toBe("startLine");
    expect(suggestClosestKey("elemntId", ["windowId", "elementId"])).toBe("elementId");
    expect(suggestClosestKey("completelyUnrelatedKey", ["path", "startLine"])).toBeNull();
  });
});
