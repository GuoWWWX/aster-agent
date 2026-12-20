import { describe, expect, it } from "vitest";
import { compileToolSchemaForProvider } from "./tool-schema-compiler.js";
import type { ModelToolDefinition } from "./model-contracts.js";

describe("tool-schema-compiler", () => {
  it("keeps simple flat schemas intact for all providers", () => {
    const simple: ModelToolDefinition = {
      description: "Read a file",
      name: "read_file",
      parameters: {
        properties: { path: { type: "string" } },
        type: "object",
      },
    };

    for (const format of ["openai-chat-completions", "openai-responses", "anthropic-messages", "google-gemini"] as const) {
      expect(compileToolSchemaForProvider(simple, format)).toEqual(simple);
    }
  });

  it("inlines $defs and cleans Gemini-incompatible keywords", () => {
    const complex: ModelToolDefinition = {
      description: "Complex tool",
      name: "complex_tool",
      parameters: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        additionalProperties: false,
        $defs: {
          Point: {
            type: "object",
            additionalProperties: false,
            properties: {
              x: { type: "integer" },
            },
            required: ["x"],
          },
        },
        properties: {
          mode: { const: "fast" },
          nullableCount: { anyOf: [{ type: "integer" }, { type: "null" }], description: "Count" },
          point: { $ref: "#/$defs/Point" },
        },
        required: ["mode", "point"],
      },
    };

    const gemini = compileToolSchemaForProvider(complex, "google-gemini");
    expect(gemini.parameters).not.toHaveProperty("$schema");
    expect(gemini.parameters).not.toHaveProperty("$defs");
    expect(gemini.parameters).not.toHaveProperty("additionalProperties");
    expect(gemini.parameters.properties).toEqual({
      mode: { enum: ["fast"] },
      nullableCount: { type: "integer", description: "Count", nullable: true },
      point: {
        type: "object",
        properties: { x: { type: "integer" } },
        required: ["x"],
      },
    });

    const openai = compileToolSchemaForProvider(complex, "openai-chat-completions");
    expect(openai.parameters).not.toHaveProperty("$defs");
    expect(openai.parameters.additionalProperties).toBe(false);
    expect((openai.parameters.properties as Record<string, unknown>).point).toMatchObject({
      additionalProperties: false,
      type: "object",
      properties: { x: { type: "integer" } },
    });
  });
});
