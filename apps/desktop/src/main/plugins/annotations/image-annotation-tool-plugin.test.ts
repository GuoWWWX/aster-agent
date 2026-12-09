import { DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION } from "@agent/protocol";
import { describe, expect, it, vi } from "vitest";
import { createImageAnnotationToolPlugin } from "./image-annotation-tool-plugin.js";
import type { ImageAnnotationService } from "../../annotations/image-annotation-service.js";
import type { RuntimeToolContext } from "../../agent/runtime-tool-context.js";

function createContext(permissionMode: RuntimeToolContext["permissionMode"]): RuntimeToolContext {
  return {
    configuration: { apiKey: "fixture", apiFormat: "openai-chat-completions", baseUrl: "https://example.test", modelId: "fixture", reasoningOptions: [] },
    contextCompressionConfiguration: DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION,
    conversationId: "11111111-1111-4111-8111-111111111111",
    emit: vi.fn(),
    onTaskListChanged: vi.fn(),
    operationOwner: {
      conversationId: "11111111-1111-4111-8111-111111111111",
      conversationTitle: "Annotation test",
      runId: "33333333-3333-4333-8333-333333333333",
    },
    permissionMode,
    projectId: "22222222-2222-4222-8222-222222222222",
    providerId: undefined,
    reasoning: undefined,
    runId: "33333333-3333-4333-8333-333333333333",
    signal: new AbortController().signal,
    toolCallId: "call-1",
  };
}

describe("image-annotation-tool-plugin", () => {
  it("requires write_file approval under ask_before_changes and emits fileChange on execution", async () => {
    const annotate = vi.fn<ImageAnnotationService["annotate"]>(() => Promise.resolve({
      outputPath: "docs/step-1.png",
      width: 800,
      height: 600,
      mimeType: "image/png" as const,
      byteLength: 128,
      annotationCount: 1,
      coordinateMode: "pixel" as const,
      previewBase64: "iVBORw0KGgo=",
    }));
    const plugin = createImageAnnotationToolPlugin({ annotate });

    const prepared = await plugin.execute({
      context: createContext("ask_before_changes"),
      rawArguments: JSON.stringify({
        sourcePath: "input.png",
        outputPath: "docs/step-1.png",
        annotations: [{ type: "step", x: 50, y: 50 }],
      }),
      toolName: "annotate_image",
    });

    expect(annotate).not.toHaveBeenCalled();
    expect(prepared.kind).toBe("approved_action");
    if (prepared.kind !== "approved_action") throw new Error("Expected approved_action");
    expect(prepared.action.permissionTool).toBe("write_file");
    expect(prepared.action.pattern).toBe("docs/step-1.png");

    const completed = await prepared.action.execute();
    expect(annotate).toHaveBeenCalledOnce();
    expect(completed).toMatchObject({
      kind: "completed",
      isError: false,
      fileChange: { operation: "write_file", path: "docs/step-1.png" },
      modelAttachments: [expect.objectContaining({ source: "generated", projectPath: "docs/step-1.png" })],
    });
  });

  it("writes directly under full_access and still emits fileChange", async () => {
    const annotate = vi.fn<ImageAnnotationService["annotate"]>(() => Promise.resolve({
      outputPath: "docs/step-2.png",
      width: 640,
      height: 480,
      mimeType: "image/png" as const,
      byteLength: 64,
      annotationCount: 1,
      coordinateMode: "pixel" as const,
    }));
    const plugin = createImageAnnotationToolPlugin({ annotate });

    const completed = await plugin.execute({
      context: createContext("full_access"),
      rawArguments: JSON.stringify({
        sourcePath: "input.png",
        outputPath: "docs/step-2.png",
        returnPreview: false,
        annotations: [{ type: "text", x: 10, y: 20, text: "说明" }],
      }),
      toolName: "annotate_image",
    });

    expect(annotate).toHaveBeenCalledOnce();
    expect(completed).toMatchObject({
      kind: "completed",
      isError: false,
      fileChange: { operation: "write_file", path: "docs/step-2.png" },
    });
  });
});
