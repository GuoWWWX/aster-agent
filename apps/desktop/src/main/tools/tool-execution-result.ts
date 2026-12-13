import type { ModelMessageAttachment } from "@agent/core";
import type { SkillSnapshotRef } from "../agent/skill-runtime.js";

export type ToolExecutionResult = {
  kind: "completed";
  content: string;
  isError: boolean;
  fileChange?: {
    operation: "write_file" | "replace_in_file" | "delete_file" | "apply_patch";
    path: string;
  };
  modelAttachments?: ModelMessageAttachment[];
  /** Local replay metadata, never part of the model-facing result. */
  activatedSkillRefs?: readonly SkillSnapshotRef[];
  commandCompletion?: Promise<ToolExecutionResult>;
  status?: "rejected";
};
