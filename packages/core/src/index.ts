export {
  createAbortError,
  isAbortError,
  throwIfAborted,
} from "./errors/abort-error.js";
export {
  reportMainError,
  sanitizeSensitiveText,
  toMainAgentError,
} from "./errors/agent-error.js";
export { CollaborationError } from "./errors/collaboration-error.js";
export {
  ModelRequestError,
  ModelResponseError,
  createModelRequestError,
  readModelErrorBody,
  summarizeModelErrorText,
} from "./errors/model-request-error.js";
export { browserNavigationError } from "./errors/browser-navigation-error.js";
export { toolErrorContent } from "./errors/tool-error.js";
export type { SecretCipher } from "./security/secret-cipher.js";
export {
  isPathInsideRoot,
  normalizePathKey,
  resolveExistingPathWithinRoot,
  resolvePathWithinRoot,
  resolveWritablePathWithinRoot,
  type WorkspacePathMessages,
} from "./security/workspace-path.js";
export {
  createAgentHomePaths,
  initializeAgentHome,
  initializeElectronUserDataPath,
  resolveAgentHomePath,
  type AgentHomeInitialization,
  type AgentHomePaths,
} from "./config/agent-home.js";
export {
  readJsonConfiguration,
  readJsonDocument,
  writeJsonConfiguration,
  writeJsonDocument,
  writeTextDocument,
} from "./config/json-configuration-file.js";
export {
  MODEL_RUNTIME_CONTEXT_KINDS,
  modelImageAttachmentCaption,
  type CompleteTurnInput,
  type ModelAuthentication,
  type ModelConfiguration,
  type ModelContextConfiguration,
  type ModelMessage,
  type ModelMessageAttachment,
  type ModelProviderAdapter,
  type ModelProviderState,
  type ModelProviderTokenUsage,
  type ModelReasoningDelta,
  type ModelToolCall,
  type ModelToolDefinition,
  type ModelTurnResult,
} from "./model/model-contracts.js";
export {
  ToolArgumentsError,
  extractToolValidationGuidance,
  modelToolParameters,
  parseAndValidateJsonSchemaArguments,
  parseToolArguments,
  parseValidatedToolArguments,
  type ToolActionValidationHint,
  type ToolArgumentIssue,
  type ToolValidationGuidance,
  type ToolValidationOptions,
} from "./model/tool-arguments.js";
export {
  DEFAULT_SAFE_ALIASES,
  normalizeArgumentsByJsonSchema,
  parseResilientJsonObject,
  suggestClosestKey,
  validateAgainstJsonSchema,
  type NormalizeToolArgumentsOptions,
} from "./model/tool-argument-normalizer.js";
export { defaultServiceName, MAX_COMMAND_TIMEOUT_MS, MAX_SERVICE_NAME_LENGTH } from "./model/command-metadata.js";
export { compileToolSchemaForProvider } from "./model/tool-schema-compiler.js";
export { openProjectDirectory } from "./projects/open-project-directory.js";
export {
  ProjectRegistry,
  type ProjectStore,
} from "./projects/project-registry.js";
export {
  readBoundedFilePreview,
  type BoundedFilePreview,
} from "./projects/read-bounded-file-preview.js";
export { escapeHtml } from "./text/html.js";
