import { z } from "zod";
import {
  modelToolParameters,
  parseValidatedToolArguments,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import {
  DEFAULT_QUERY_MATCHES,
  DEFAULT_READ_LINES,
  MAX_CONTEXT_LINES,
  MAX_QUERY_MATCHES,
  MAX_READ_LINES,
  ToolOutputStore,
} from "../storage/tool-output-store.js";
import type { ToolExecutionPolicy } from "./tool-execution-policy.js";
import type { ToolExecutionResult } from "./tool-execution-result.js";
import { getToolValidationOptions } from "./tool-manual-catalog.js";

export const READ_TOOL_OUTPUT_TOOL_NAME = "read_tool_output";

const readToolOutputArgumentsSchema = z.object({
  outputId: z.string().trim().min(1).max(96)
    .describe("Exact outputId shown in a pruned, offloaded, or spilled tool output notice."),
  query: z.string().min(1).max(400).optional()
    .describe("Optional text or regex pattern to search matching lines inside the saved output."),
  regex: z.boolean().default(false)
    .describe("Interpret query as a regular expression instead of a literal substring."),
  caseSensitive: z.boolean().default(false)
    .describe("Whether query matching is case-sensitive."),
  contextLines: z.number().int().min(0).max(MAX_CONTEXT_LINES).default(2)
    .describe("Context lines shown before and after each search match."),
  maxMatches: z.number().int().min(1).max(MAX_QUERY_MATCHES).default(DEFAULT_QUERY_MATCHES)
    .describe("Maximum matched lines returned in search mode."),
  startLine: z.number().int().min(1).optional()
    .describe("1-based start line for paged reading when query and tailLines are omitted."),
  lineCount: z.number().int().min(1).max(MAX_READ_LINES).optional()
    .describe(`Number of lines to read from startLine (default ${DEFAULT_READ_LINES}, max ${MAX_READ_LINES}).`),
  tailLines: z.number().int().min(1).max(MAX_READ_LINES).optional()
    .describe(`Read the last N lines of the saved output (max ${MAX_READ_LINES}; ideal for command errors/summaries).`),
  charOffset: z.number().int().min(0).optional()
    .describe("Optional 0-based character offset for paging ultra-long single-line outputs when line pagination hits truncation."),
}).strict();

/** Lets the model read line ranges, tails, or filtered matches from saved conversation tool outputs. */
export class ToolOutputTool {
  public constructor(private readonly store: ToolOutputStore) {}

  public getDefinitions(): ModelToolDefinition[] {
    return [
      {
        description:
          "Read or search a saved full tool output or command log by outputId (when output was pruned, offloaded, or exceeded memory retention). Supports startLine+lineCount pagination, tailLines for recent lines, and query search (literal or regex).",
        name: READ_TOOL_OUTPUT_TOOL_NAME,
        parameters: modelToolParameters(readToolOutputArgumentsSchema),
      },
    ];
  }

  public getExecutionPolicy(): ToolExecutionPolicy {
    return { group: "read", kind: "parallel" };
  }

  public async execute(conversationId: string, rawArguments: string): Promise<ToolExecutionResult> {
    try {
      const input = parseValidatedToolArguments(
        readToolOutputArgumentsSchema,
        rawArguments,
        getToolValidationOptions(READ_TOOL_OUTPUT_TOOL_NAME),
      );
      const value = await this.store.readOutput({
        conversationId,
        outputId: input.outputId,
        regex: input.regex,
        caseSensitive: input.caseSensitive,
        contextLines: input.contextLines,
        maxMatches: input.maxMatches,
        ...(input.query === undefined ? {} : { query: input.query }),
        ...(input.startLine === undefined ? {} : { startLine: input.startLine }),
        ...(input.lineCount === undefined ? {} : { lineCount: input.lineCount }),
        ...(input.tailLines === undefined ? {} : { tailLines: input.tailLines }),
        ...(input.charOffset === undefined ? {} : { charOffset: input.charOffset }),
      });
      return {
        content: JSON.stringify({ ok: true, value }),
        isError: false,
        kind: "completed",
      };
    } catch (error) {
      return {
        content: toolErrorContent(error, `tool:${READ_TOOL_OUTPUT_TOOL_NAME}`),
        isError: true,
        kind: "completed",
      };
    }
  }
}
