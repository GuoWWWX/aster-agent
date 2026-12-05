import type { ModelMessageAttachment } from "../model/model-contracts.js";

export type ToolExecutionResult = {
  kind: "completed";
  content: string;
  isError: boolean;
  fileChange?: {
    operation: "write_file" | "replace_in_file" | "delete_file" | "apply_patch";
    path: string;
  };
  modelAttachments?: ModelMessageAttachment[];
  commandCompletion?: Promise<ToolExecutionResult>;
  status?: "rejected";
};
