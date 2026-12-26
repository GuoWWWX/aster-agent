import type { ControlPreviews } from "../computer-use/control-previews.js";
import { imageGenerationResultSchema, isChatModel, isImageGenerationModel, TASK_BOARD_PLUGIN_ID } from "@agent/protocol";
import { ImageGenerationTool } from "../tools/image-generation-tool.js";
import type { MemoryPromptContext } from "../memory/memory-prompt-builder.js";
import path from "node:path";
import type { PostTeamChatInput, TeamChatMessage } from "@agent/protocol";
import { CollaborationTool } from "./collaboration-tool.js";
import { RuntimeProgress } from "./runtime-progress.js";
import { PlanSession, loadedPlanningSkill } from "../plans/plan-session.js";
import { PlanStore } from "../plans/plan-store.js";
import { PreviewReview } from "./preview-review.js";
import { modelSupportsVision } from "@agent/protocol";
import { HtmlPresentationTool, resolveHtmlPresentationSource } from "../tools/html-presentation-tool.js";
import { randomUUID } from "node:crypto";
import { UserQuestionService } from "./user-question-service.js";
import { UserQuestionTool } from "./user-question-tool.js";
import type { ConversationTerminal, RegisterConversationTerminalInput, TerminalSessionOutput, TerminalSessionOutputInput, BackgroundCommand, BackgroundCommandOutput, ReadBackgroundCommandInput, AnswerUserQuestionInput, UserQuestion } from "@agent/protocol";
import { z } from "zod";
import { approveToolChangeInputSchema, CONTEXT_MESSAGE_OVERHEAD_TOKENS, DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION, conversationContextUsageSchema, conversationRunEventSchema, conversationToolItemSchema, estimateContextTokens, formatAgentError, isRecord, resolveContextCompressionThresholdTokens, type ContextCompressionConfiguration, type ContextCompressionThreshold, type AgentDirectoryConfiguration, type AgentAvatarIcon, type AgentPermissionRule, type AgentPermissionTool, type ApplicationSettings, type PermissionPolicy, type ConversationAgentBinding, type ConversationAgentMessageItem, type ConversationAttachment, type ConversationMessageItem, type ConversationMessageSubmission, type ConversationModelSelection, type ConversationModelRetryItem, type ConversationPendingMessage, type ConversationContextUsage, sendConversationMessageInputSchema, type ConversationPermissionMode, type ConversationRunEvent, type ConversationSummary, type ConversationToolExecutionMode, type ConversationToolItem, type ModelReasoningOption, type ModelRuntimeStatus, replaceLatestConversationMessageInputSchema, type ReplaceLatestConversationMessageInput, type RunAccepted, type SendConversationMessageInput } from "@agent/protocol";
import { isAbortError, modelToolParameters, parseResilientJsonObject, parseValidatedToolArguments, reportMainError, suggestClosestKey, toMainAgentError } from "@agent/core";
import { toolErrorContent } from "@agent/core";
import type { ModelConfiguration, ModelContextConfiguration } from "@agent/core";
import { type CompleteTurnInput, type ModelMessage, type ModelProviderAdapter, type ModelToolCall, type ModelToolDefinition, type ModelTurnResult } from "@agent/core";
import { ModelAdapterRegistry } from "../model/model-adapter-registry.js";
import { resolveConfiguredReasoning } from "../model/model-reasoning.js";
import { ModelResponseError } from "@agent/core";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase, agentMessageModelContent, type CompleteRunInput, type QueuedRunRecovery, type StoredPendingMessage, type SubagentTask } from "../storage/agent-database.js";
import type { PluginCatalogRecord } from "../plugins/plugin-catalog.js";
import { ConversationAttachmentStore } from "../storage/conversation-attachment-store.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { EventProjector } from "../storage/event-projector.js";
import { ThreadLog, skillSnapshotFromResult, type ThreadLogEvent, type ThreadLogEventInput } from "../storage/thread-log.js";
import { isLocalHistoryConversation } from "../storage/thread-log-local-replay.js";
import { ToolOutputStore } from "../storage/tool-output-store.js";
import type { UsageHistory } from "../storage/thread-log-read-index.js";
import { ThreadLogLegacyImporter } from "../storage/thread-log-legacy-importer.js";
import { RuntimeDispatchQueue } from "./runtime-dispatch-queue.js";
import { RunCoordinator } from "./run-coordinator.js";
import { ModelGateway } from "../model/model-gateway.js";
import { changedRuntimeContexts } from "./runtime-context-snapshots.js";
import type { ConversationTitleGenerator } from "./conversation-title-generator.js";
import { TaskListTool } from "../tasks/task-list-tool.js";
import { ConversationAttachmentTool } from "../tools/conversation-attachment-tool.js";
import { WebSearchTool } from "../tools/web-search-tool.js";
import { WorkspaceTerminalTool } from "../tools/workspace-terminal-tool.js";
import type { WorkspaceTerminalTabPort } from "../tools/workspace-terminal-tab-controller.js";
import type { TerminalSessionPort } from "../tools/terminal-session-controller.js";
import { BrowserToolPlugin } from "../plugins/browser-tool-plugin.js";
import type { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { ProjectToolRegistry, type PreparedApprovedAction, type PreparedCommand, type PreparedExternalFileRead, type PreparedFileChange, type ProjectOperationOwner, type ToolExecution, type ToolExecutionResult } from "../tools/project-tool-registry.js";
import { ToolOutputTool } from "../tools/tool-output-tool.js";
import { estimateModelMessagesTokens, normalizeModelFacingToolOutputs, parseContextSummary } from "./context-manager.js";
import { emergencyShrinkMessagesForOverflow, enforceHardInputBudget, type ToolOutputSpillContext } from "./tool-output-offload.js";
import { canRecallUploads, ContextCompiler, transientImageContextMessage } from "./context-compiler.js";
import { startSideHandoff } from "./side-conversation-handoff.js";
import { activeTaskListContextMessage, activeTaskListContextTokens, unfinishedChecklistNotice } from "./task-list-context.js";
import { buildConversationReferenceBundle, resolveConversationReferenceBudget, type ConversationReferenceHistory } from "./conversation-reference.js";
import { ThreadLogReferenceReader } from "../storage/thread-log-reference-reader.js";
import { AgentCommunicationTool } from "./agent-communication-tool.js";
import { runAgentLoop, type AgentLoopCallbacks, type AgentLoopModelCallHooks, type AgentLoopModelRetry } from "./agent-loop.js";
import {
  APPLICATION_RETRY_HISTORY_LIMIT, applicationOpenTurn, explicitApplicationOpen, isExplicitApplicationRetry,
  resolveApplicationOpenRetry, type ApplicationOpenIntent,
} from "./application-open-intent.js";
import { requiredSkillForTool, resolveActiveSkillContextBudget, SkillRuntime, type SkillRuntimeContext, type SkillSnapshotRef } from "./skill-runtime.js";
import { SubagentTool } from "./subagent-tool.js";
import {
  resolveDelegationModelSelection,
  resolveInheritedConversationModelSelection,
  type DelegationModelOverride,
} from "./delegation-model-selection.js";
import { QuickCoordinationTool } from "./quick-coordination-tool.js";
import { TEAM_HANDOFF_POLICY, TeamWorkItemTool, type TeamWorkItemDispatcher } from "./team-work-item-tool.js";
import { baseSystemPromptForTools } from "./prompts/prompt-assets.js";
import { agentToolRoleInstructions, capabilitiesForAgentRole, resolveAllowedToolsForRole, type AgentToolRole } from "./agent-tool-scope.js";
import { buildCollaborationContext, groupUserRequest } from "./runtime/collaboration-context.js";
import { computeConversationContextUsage } from "./runtime/context-usage-calculator.js";
import { applyDelegatedModelOverride, resolveWorkItemModelOverride } from "./runtime/delegation-model-override.js";
import {
  appendOutputTruncationNotice,
  conversationIdentityContext,
  isOutputLengthTruncated,
  MAX_OUTPUT_TOKENS,
  modelRequestMessageBudget,
  replaceStoredVisibleMessageContent,
  resolveContextCompressionConfiguration,
  resolveTurnMaxOutputTokens,
  steerModelContent,
  supersedeFailedRunModelContent,
  type BuiltContextSnapshot,
} from "./runtime/output-and-context-helpers.js";
import { ToolHandlerRegistry, type ToolHandler } from "../tools/tool-handler-registry.js";
import { MAX_PARALLEL_COMMAND_TOOL_CALLS, MAX_PARALLEL_READ_TOOL_CALLS } from "../tools/tool-execution-policy.js";
import { isManualContextCompactionCommand, createTurnSummarySourceMessages, createLocalTurnSummary, shouldGenerateModelTurnSummary } from "./runtime-turn-summary.js";
import { ToolCallLimitError, ModelToolCallValidationError, ToolApprovalExpiredError, type ToolCallResult, toolCallResultSchema } from "./runtime-tool-results.js";
import { createRunExecutionSnapshot, assertRunToolManifestMatchesSnapshot, assertRunConfigurationMatchesSnapshot } from "./runtime-execution-snapshot.js";
import { type PermissionDecision, type SessionPermissionGrant, type AutomaticApprovalReview, AUTOMATIC_APPROVAL_REVIEW_PROMPT, parseAutomaticApprovalReview, requiresManualApprovalReview, DEFAULT_APPLICATION_PERMISSION_POLICIES, runtimeToolPermissionCategory, unavailableRuntimeToolReason, normalizePermissionCandidate, permissionRuleMatches, sessionPermissionGrantMatches } from "./runtime-permission-policy.js";
import { waitForRetryDelay } from "./runtime-model-retry.js";
import { createRuntimeModelRetryPolicy } from "./runtime-model-retry-policy.js";
import { RuntimeContextCompactor, type ContextCompactor } from "./runtime-context-compactor.js";
import { RuntimeToolCallLedger } from "./runtime-tool-call-ledger.js";
import { executeRuntimeToolBatch } from "./runtime-tool-batch-executor.js";
import { agentResultReceiptContent } from "./runtime-agent-receipts.js";
import type { RuntimeToolContext } from "./runtime-tool-context.js";
import { createAttachmentToolHandler, createHtmlPresentationToolHandler, createToolOutputToolHandler, createWorkspaceToolHandlers } from "./runtime-workspace-tool-handlers.js";
import { createToolPluginIndex, toToolHandler, type AgentToolPlugin, type ToolPluginIndex } from "../plugins/tool-plugin.js";
import { activationInput } from "../tools/deferred-tool-catalog.js";
import { compareDeferredTools, resolveDeferredToolCall, summarizeActivatedToolkitTools, ToolDisclosureManager } from "../tools/tool-disclosure-manager.js";
import { buildToolManual, getToolValidationOptions } from "../tools/tool-manual-catalog.js";

// This is an emergency circuit breaker, not a normal task budget. Ordinary
// runs should stop because the model finishes, not because this limit is low.
const MAX_AGENT_LOOPS = 64;

const FINAL_TOOL_CAPABLE_MODEL_TURN = MAX_AGENT_LOOPS - 2;

const FINAL_MODEL_TURN = MAX_AGENT_LOOPS - 1;

const MAX_TOOL_CALLS_PER_MODEL_TURN = 32;

const MAX_CONTEXT_COMPACTIONS_PER_RUN = 3;

const MAX_MODEL_RECONNECT_ATTEMPTS = 5;

const MAX_APPROVAL_REVIEW_REQUEST_CHARACTERS = 4_000;

const DEFAULT_PERMISSION_MODE: ConversationPermissionMode = "ask_before_changes";

const CONTEXT_COMPACTION_ACTIVITY_NAME = "compact_context";

type ModelConfigurationProvider = {
  getConfiguration(providerId?: string, modelId?: string): ModelConfiguration;
  getContextConfiguration?: (
    providerId?: string,
    modelId?: string,
  ) => ModelContextConfiguration;
  getStatus?: () => ModelRuntimeStatus;
  setModelConnectionStatus?: (
    providerId: string,
    modelId: string,
    status: "healthy" | "error"
  ) => void;
};

type ContextCompressionConfigurationProvider = {
  getConfiguration(): ContextCompressionConfiguration;
};

type AgentDirectoryConfigurationProvider = {
  getConfiguration(): AgentDirectoryConfiguration;
};

type ApplicationSettingsProvider = {
  getConfiguration(): ApplicationSettings;
  saveConfiguration(configuration: ApplicationSettings): ApplicationSettings;
};

type PluginCatalogProvider = {
  list(): readonly PluginCatalogRecord[];
};

const defaultContextCompressionConfigurationProvider: ContextCompressionConfigurationProvider = {
  getConfiguration: () => DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION
};

type RunEventEmitter = (event: ConversationRunEvent) => void;

type SendMessageOptions = {
  questionAnswerId?: string;
  allowManagedTeamWorkItemExecution?: boolean;
  beforeRunScheduled?: (accepted: RunAccepted) => void;
  /** Keeps an internal execution prompt from replacing a user-facing Conversation title. */
  titleOverride?: string;
};

type RuntimeToolExecutionInput = Omit<RuntimeToolContext, "onTaskListChanged" | "signal"> & {
  onTaskListChanged?: RuntimeToolContext["onTaskListChanged"];
  previewReview?: PreviewReview | undefined;
  planSession?: PlanSession | null;
  controller: AbortController;
};

type RuntimeToolCallInput = RuntimeToolExecutionInput & {
  executionMode: ConversationToolExecutionMode;
  toolBatchId: string;
  toolCall: ModelToolCall;
};

type RetryWaiter = (delayMs: number, signal: AbortSignal) => Promise<void>;

type ModelTurnRequest = Omit<CompleteTurnInput, "onTextDelta"> & {
  conversationId: string;
  emit: RunEventEmitter;
  messageId: string;
  onTextDelta?: (delta: string) => void;
  runId: string;
};

type PendingChangeApproval = {
  conversationId: string;
  emit: RunEventEmitter;
  pattern: string;
  permissionTool: AgentPermissionTool;
  promise: Promise<boolean>;
  resolve: (approved: boolean) => void;
  decision: boolean | null;
  runId: string;
  tool: ReturnType<typeof conversationToolItemSchema.parse>;
};

type PreparedConversationMessage = {
  configuration: ModelConfiguration;
  contextCompressionConfiguration: ContextCompressionThreshold;
  input: SendConversationMessageInput;
  modelInputContent: string;
  permissionMode: ConversationPermissionMode;
  reasoning: ModelReasoningOption | undefined;
};

type BuiltContext = BuiltContextSnapshot;

type RuntimeWorkspace = {
  id: string;
  kind: "conversation" | "project";
  name: string;
  rootPath: string;
  rootPaths?: string[] | undefined;
};

export class AgentRuntime {
  private readonly dispatchQueue = new RuntimeDispatchQueue();

  private readonly runCoordinator = new RunCoordinator(this.dispatchQueue);
  private stoppingRuns = false;
  private stopRunsPromise: Promise<void> | null = null;
  private readonly pendingAgentWakes = new Map<string, { timer: ReturnType<typeof setTimeout>; depth: number }>();
  private readonly pendingQueuePaused = new Map<string, boolean>();


  private readonly modelGateway: ModelGateway;

  private readonly contextCompiler: ContextCompiler;
  private readonly contextSummarizer: RuntimeContextCompactor;

  private readonly agentMessageDepthByRun = new Map<string, number>();

  private readonly agentMessagesToReplyByRun = new Map<string, ConversationAgentMessageItem[]>();

  private readonly agentInputsForSummaryByRun = new Map<
    string,
    ConversationAgentMessageItem[]
  >();

  private readonly activeSkillRefsByRun = new Map<string, Map<string, SkillSnapshotRef>>();
  private readonly modelVisibleSkillsByRun = new Map<string, SkillSnapshotRef[]>();
  private readonly consecutiveValidationFailuresByRun = new Map<string, Map<string, number>>();
  private readonly toolDisclosure = new ToolDisclosureManager();

  private readonly toolCallLedger = new RuntimeToolCallLedger();

  private readonly pendingChangeApprovals = new Map<string, PendingChangeApproval>();

  /** Session grants intentionally survive Runs but disappear on app restart. */
  private readonly sessionPermissionGrants = new Map<string, SessionPermissionGrant[]>();

  private readonly taskListTool: TaskListTool;

  private readonly attachmentTool: ConversationAttachmentTool | null;
  private readonly controlPreviews: ControlPreviews | undefined;
  private readonly toolOutputStore: ToolOutputStore | null;
  private readonly toolOutputTool: ToolOutputTool | null;
  private readonly imageGenerationTool: ImageGenerationTool | null;

  private readonly agentCommunicationTool: AgentCommunicationTool;
  private readonly referenceHistory: ConversationReferenceHistory;

  private readonly subagentTool: SubagentTool;
  private readonly quickCoordinationTool: QuickCoordinationTool;
  private readonly claimedPendingMessagesByRun = new Map<string, string[]>();
  public readonly userQuestions: UserQuestionService;
  private readonly userQuestionTool: UserQuestionTool;

  private readonly webSearchTool: WebSearchTool;

  private readonly teamWorkItemTool: TeamWorkItemTool;
  private readonly activeTeamCollaborationInstanceByConversation = new Map<string, string>();

  private teamWorkItemDispatcher: TeamWorkItemDispatcher | null = null;
  private companionProjectAccessGuard: ((conversationId: string, projectId: string) => boolean) | null = null;

  private readonly workspaceTerminalTool: WorkspaceTerminalTool | null;

  private readonly browserToolPlugin: BrowserToolPlugin | null;

  private readonly generateTurnSummaries: boolean;
  private readonly progressiveToolDisclosure: boolean;
  private readonly companionBindingFor: ((conversationId: string) => ConversationAgentBinding | undefined) | undefined;
  private readonly memoryPromptFor: ((input: { conversationId: string; role: AgentToolRole; latestUserContent: string }) => MemoryPromptContext | null) | undefined;
  private readonly titleJobs = new Map<string, { controller: AbortController; finished: Promise<void> }>();
  private readonly turnSummaryJobs = new Map<string, {
    conversationId: string; controller: AbortController; finished: Promise<void>;
  }>();

  private readonly toolHandlers: ToolHandlerRegistry<RuntimeToolContext>;

  private readonly toolPlugins: readonly AgentToolPlugin<RuntimeToolContext>[];

  private readonly toolPluginIndex: ToolPluginIndex<RuntimeToolContext>;

  public constructor(
    private readonly database: AgentDatabase,
    private readonly credentials: ModelConfigurationProvider,
    private readonly projects: ProjectRegistry,
    private readonly tools: ProjectToolRegistry,
    model: ModelProviderAdapter = new ModelAdapterRegistry(),
    private readonly waitForRetry: RetryWaiter = waitForRetryDelay,
    private readonly contextCompression: ContextCompressionConfigurationProvider =
      defaultContextCompressionConfigurationProvider,
    contextCompactor: ContextCompactor | null = null,
    private readonly attachments: ConversationAttachmentStore | null = null,
    private readonly agentDirectory: AgentDirectoryConfigurationProvider | null = null,
    private readonly skillRuntime: SkillRuntime | null = null,
    private readonly legacyCheckpoints: { deleteThread(runId: string): Promise<void> } | null = null,
    webSearchTool: WebSearchTool = new WebSearchTool(),
    private readonly applicationSettings: ApplicationSettingsProvider | null = null,
    private readonly threadLog: ThreadLog | null = null,
    private readonly eventProjector: EventProjector | null = null,
    private readonly threadLogLegacyImporter: ThreadLogLegacyImporter | null = null,
    private readonly pluginCatalog: PluginCatalogProvider | null = null,
    workspaceTerminalTabs: WorkspaceTerminalTabPort | null = null,
    terminalSessions: TerminalSessionPort | null = null,
    browserToolPlugin: BrowserToolPlugin | null = null,
    features: {
      generateTurnSummaries?: boolean;
      progressiveToolDisclosure?: boolean;
      companionBindingFor?: (conversationId: string) => ConversationAgentBinding | undefined;
      memoryPromptFor?: (input: { conversationId: string; role: AgentToolRole; latestUserContent: string }) => MemoryPromptContext | null;
      controlPreviews?: ControlPreviews;
      toolOutputStore?: ToolOutputStore | null;
      toolPlugins?: readonly AgentToolPlugin<RuntimeToolContext>[];
      workspaceTerminalTool?: WorkspaceTerminalTool;
    } = {},
    private readonly conversationLifecycle: ConversationLifecycleService | null = null,
    private readonly computerUseTool: ComputerUseTool | null = null,
    private readonly titleGenerator: Pick<ConversationTitleGenerator, "generate"> | null = null,
    private readonly presentationTool: HtmlPresentationTool | null = null,
  ) {
    this.modelGateway = new ModelGateway(model);
    this.contextSummarizer = new RuntimeContextCompactor(
      this.modelGateway, database, waitForRetry, contextCompactor, MAX_MODEL_RECONNECT_ATTEMPTS,
    );
    this.userQuestions = new UserQuestionService({
      conversation: (id) => this.database.getConversation(id),
      list: (id) => this.database.listUserQuestions(id),
      get: (id) => this.database.getUserQuestion(id),
      delivered: (id, conversationId) => this.database.wasUserQuestionAnswerDelivered(id, conversationId),
      validateAttachments: (question, ids) => {
        if (ids.length === 0) return;
        if (this.attachments === null) throw new Error("附件服务不可用。");
        const drafts = new Set(this.database.listDraftConversationAttachments(question.conversationId).map(attachment => attachment.id));
        if (ids.some(id => !drafts.has(id))) throw new Error("回答附件必须属于发起提问的对话，且尚未发送。");
      },
      save: (question) => {
        const event = { type: "user_question_updated" as const, payload: { question } };
        if (this.threadLog !== null && this.eventProjector !== null) this.appendWriteAheadThreadLog(question.displayConversationId, event);
        else this.database.applyUserQuestionProjectionEvent(question.displayConversationId, event);
      },
      deliver: (question, conversationId, content, emit) => {
        this.eventProjector?.ensureConversationHistoryProjected(conversationId);
        const target = this.database.getConversation(conversationId);
        if (conversationId === question.conversationId && question.teamWorkItemId !== target.teamWorkItemId) {
          throw new Error("提问所属的团队工作项已切换，请在原工作项中继续处理；回答已保存。");
        }
        const previous = this.database.getLatestRunExecutionSnapshot(conversationId);
        const selection = target.modelSelection ?? (previous?.providerId === null || previous?.providerId === undefined ? null : { providerId: previous.providerId, modelId: previous.modelId, reasoning: previous.reasoning });
        const input: SendConversationMessageInput = { conversationId, content, deliveryMode: "steer", permissionMode: target.permissionMode ?? previous?.permissionMode ?? DEFAULT_PERMISSION_MODE,
          ...(conversationId !== question.conversationId || (question.answerAttachmentIds?.length ?? 0) === 0 ? {} : { attachmentIds: question.answerAttachmentIds }),
          ...(selection === null ? {} : { providerId: selection.providerId, modelId: selection.modelId, ...(selection.reasoning === null ? {} : { reasoning: selection.reasoning }) }) };
        if (target.teamWorkItemId !== null) {
          if (this.teamWorkItemDispatcher?.deliverQuestionAnswer === undefined) throw new Error("团队提问暂时无法继续，请重试送达。");
          this.teamWorkItemDispatcher.deliverQuestionAnswer(input, question.id, emit);
        } else this.sendMessage(input, emit, { questionAnswerId: question.id, titleOverride: target.title });
      },
    });
    this.userQuestionTool = new UserQuestionTool(this.userQuestions);
    this.taskListTool = new TaskListTool(database);
    this.quickCoordinationTool = new QuickCoordinationTool(database);
    this.referenceHistory = threadLog === null ? database : new ThreadLogReferenceReader(database, threadLog);
    this.agentCommunicationTool = new AgentCommunicationTool(database, this.referenceHistory, input => {
      if (this.teamWorkItemDispatcher?.resizeWorkers === undefined) throw new Error("团队扩缩容服务尚不可用。");
      return this.teamWorkItemDispatcher.resizeWorkers(input);
    });
    const getModelStatus = credentials.getStatus;
    this.imageGenerationTool = attachments === null || getModelStatus === undefined ? null : new ImageGenerationTool({
      getStatus: () => getModelStatus.call(credentials),
      getConfiguration: (providerId, modelId) => credentials.getConfiguration(providerId, modelId),
    }, attachments);
    this.subagentTool = new SubagentTool(
      database,
      getModelStatus === undefined ? undefined : () => getModelStatus.call(credentials),
      (runId) => this.runCoordinator.get(runId)?.controller.signal.aborted === false,
    );
    this.webSearchTool = webSearchTool;
    this.teamWorkItemTool = new TeamWorkItemTool(
      database,
      () => this.agentDirectory?.getConfiguration() ?? null,
      () => this.teamWorkItemDispatcher,
    );
    this.workspaceTerminalTool = features.workspaceTerminalTool ?? (workspaceTerminalTabs === null || terminalSessions === null
      ? null
      : new WorkspaceTerminalTool(workspaceTerminalTabs, terminalSessions, this.tools));
    this.browserToolPlugin = browserToolPlugin;
    this.generateTurnSummaries = features.generateTurnSummaries === true;
    this.progressiveToolDisclosure = features.progressiveToolDisclosure === true;
    this.companionBindingFor = features.companionBindingFor;
    this.memoryPromptFor = features.memoryPromptFor;
    this.attachmentTool = attachments === null
      ? null
      : new ConversationAttachmentTool(attachments);
    this.controlPreviews = features.controlPreviews;
    this.toolOutputStore = features.toolOutputStore ?? null;
    this.toolOutputTool = this.toolOutputStore === null
      ? null
      : new ToolOutputTool(this.toolOutputStore);
    this.contextCompiler = new ContextCompiler(database, attachments, threadLog, this.toolOutputStore);
    this.toolPlugins = features.toolPlugins ?? [];
    this.toolPluginIndex = createToolPluginIndex(this.toolPlugins);
    this.toolHandlers = this.createToolHandlerRegistry();
  }

  public setTeamWorkItemDispatcher(dispatcher: TeamWorkItemDispatcher): void {
    this.teamWorkItemDispatcher = dispatcher;
  }

  public deliverTeamWorkItemResult(
    input: {
      error: string | null;
      executionConversationId: string;
      resultSummary: string | null;
      runId: string;
      sourceConversationId: string;
      status: "completed" | "failed";
      title: string;
      workItemId: string;
    },
    emit: RunEventEmitter,
  ): ConversationAgentMessageItem | null {
    if (!this.database.isOpen() || !this.database.hasConversation(input.sourceConversationId)) {
      return null;
    }
    this.eventProjector?.ensureConversationHistoryProjected(input.sourceConversationId);
    const message = this.database.deliverTeamWorkItemResult({
      ...input,
      autoWake: !this.stoppingRuns,
    });
    if (message === null) return null;
    this.emit(emit, {
      conversation: this.database.getConversation(input.sourceConversationId),
      type: "conversation.updated",
    });
    this.agentCommunicationTool.notifyMessage(message);
    this.handleAgentMessageSent(message, emit, 1);
    return message;
  }

  public setCompanionProjectAccessGuard(
    guard: (conversationId: string, projectId: string) => boolean,
  ): void {
    this.companionProjectAccessGuard = guard;
  }

  private enabledPluginSnapshots(): { contentHash: string; id: string; version: string }[] {
    if (this.pluginCatalog === null) return [];
    return this.pluginCatalog.list()
      .filter((plugin) => plugin.enabled)
      .map((plugin) => ({
        contentHash: plugin.contentHash,
        id: plugin.id,
        version: plugin.version,
      }));
  }

  private appendShadowThreadLog(
    conversationId: string,
    event: ThreadLogEventInput,
    uniquePayloadField?: string,
  ): void {
    if (this.threadLog === null) return;
    try {
      const project = (appended: ThreadLogEvent): void => {
        this.eventProjector?.projectEvent(conversationId, appended);
      };
      if (uniquePayloadField === undefined) this.threadLog.journal.record(conversationId, event, project);
      else this.threadLog.journal.recordIfMissing(conversationId, event, uniquePayloadField, project);
    } catch (error) {
      const agentError = toMainAgentError(error, {
        operation: "thread_log.shadow_append",
      });
      reportMainError(agentError, error);
      throw error;
    }
  }

  /**
   * Write-ahead events are durable before their process-local projection is
   * updated. This is used where replay must resume an interrupted operation.
   */
  private appendWriteAheadThreadLog(
    conversationId: string,
    event: ThreadLogEventInput,
  ): boolean {
    const projector = this.eventProjector;
    if (this.threadLog === null || projector === null) return false;
    this.threadLog.journal.record(conversationId, event, appended => {
      try {
        projector.projectBusinessEvent(conversationId, appended);
      } catch (error) {
        // Retain the legacy notification policy in synchronous mode; the
        // journal still precedes the business projection and notification.
        console.error("ThreadLog projection failed after durable append.", error);
      }
    });
    return true;
  }

  private skillRuntimeContext(
    conversation: ConversationSummary,
    projectId: string | undefined,
    activeSkillIds?: readonly string[],
  ): SkillRuntimeContext {
    // A temporary conversation may have its own workspace project record, but
    // it is not a project-scoped conversation and must not unlock project
    // Skills. The persisted conversation binding is the authoritative scope.
    const scopedProjectId = conversation.projectId === null ? undefined : projectId;
    let allowedSkillIds: readonly string[] | undefined;
    if (conversation.agentId !== null) {
      const agent = this.agentDirectory?.getConfiguration().agents.find(
        (candidate) => candidate.id === conversation.agentId,
      );
      if (agent === undefined || !agent.enabled) {
        allowedSkillIds = [];
      } else if (agent.capabilityScope === "custom") {
        allowedSkillIds = agent.skillIds;
      }
    }
    return {
      projectId: scopedProjectId,
      ...(activeSkillIds === undefined ? {} : { activeSkillIds }),
      ...(allowedSkillIds === undefined ? {} : { allowedSkillIds }),
      ...(conversation.teamId === null ? {} : { teamId: conversation.teamId }),
    };
  }

  private createToolHandlerRegistry(): ToolHandlerRegistry<RuntimeToolContext> {
    const htmlPresentationTool = this.presentationTool ?? new HtmlPresentationTool(async conversationId => {
      const conversation = this.database.getConversation(conversationId);
      return (await this.projects.ensureWorkspaceRoot(conversation.projectId ?? conversation.id)).rootPath;
    }, null, (conversationId, reference) => resolveHtmlPresentationSource(
      this.database.listTimeline(conversationId).filter(item => item.kind === "tool" || item.kind === "message"), reference));
    const collaborationTool = new CollaborationTool(this.database);
    const handlers: ToolHandler<RuntimeToolContext>[] = [
      {
        execute: ({ context, rawArguments, toolName }) => collaborationTool.execute({
          name: toolName, arguments: rawArguments, conversationId: context.conversationId, runId: context.runId,
          toolCallId: context.toolCallId ?? `${context.runId}:${toolName}`,
          post: () => { throw new Error("协调选择不直接公开发言。"); },
          routed: () => this.dispatchTeamChat(context.emit),
          changed: () => {
            const room = this.database.collaboration.coordinatorRoom(context.conversationId);
            if (room !== null) this.emit(context.emit, { type: "collaboration.changed", conversationId: context.conversationId, teamInstanceId: room.teamInstanceId });
          },
        }),
        getDefinitions: () => collaborationTool.coordinatorDefinitions(),
        getExecutionPolicy: ({ toolName }) => collaborationTool.policy(toolName),
        isAvailable: ({ conversationId }) => conversationId !== undefined && this.database.collaboration.coordinatorRoom(conversationId) !== null,
      },
      {
        execute: ({ context, rawArguments, toolName }) => collaborationTool.execute({
          name: toolName, arguments: rawArguments, conversationId: context.conversationId,
          runId: context.runId, toolCallId: context.toolCallId ?? `${context.runId}:${toolName}`,
          onModelOverride: (targetIds, override) => this.applyDelegatedModelOverride({
            context,
            override,
            targetConversationIds: targetIds,
          }),
          post: message => this.postTeamChat(message, context.emit, context.conversationId, context.runId),
          changed: () => this.emit(context.emit, { type: "collaboration.changed", conversationId: context.conversationId }),
        }),
        getDefinitions: () => collaborationTool.definitions(false),
        getExecutionPolicy: ({ toolName }) => collaborationTool.policy(toolName),
        isAvailable: ({ conversationId, toolName }) => conversationId !== undefined &&
          (toolName === undefined || !["read_team_messages", "post_team_message"].includes(toolName) || this.database.getTeamInstanceForConversation(conversationId) !== null),
      },
      {
        execute: ({ context, rawArguments, toolName }) => collaborationTool.execute({
          name: toolName, arguments: rawArguments, conversationId: context.conversationId,
          runId: context.runId, toolCallId: context.toolCallId ?? `${context.runId}:${toolName}`,
          onModelOverride: (targetIds, override) => this.applyDelegatedModelOverride({
            context,
            override,
            targetConversationIds: targetIds,
          }),
          post: message => this.postTeamChat(message, context.emit, context.conversationId, context.runId),
          changed: () => this.emit(context.emit, { type: "collaboration.changed", conversationId: context.conversationId }),
        }),
        getDefinitions: () => collaborationTool.definitions(true).filter(tool => ["read_team_messages", "post_team_message"].includes(tool.name)),
        getExecutionPolicy: ({ toolName }) => collaborationTool.policy(toolName),
        isAvailable: ({ conversationId }) => conversationId !== undefined && this.database.getTeamInstanceForConversation(conversationId) !== null,
      },
      createHtmlPresentationToolHandler(htmlPresentationTool, (conversationId) =>
        capabilitiesForAgentRole(this.toolRole(this.database.getConversation(conversationId))).canInspectHtmlInline),
      {
        execute: ({ context, rawArguments, toolName }) => this.userQuestionTool.execute({ toolName, rawArguments,
          conversationId: context.conversationId, runId: context.runId, toolCallId: context.toolCallId ?? context.runId, signal: context.signal, emit: context.emit }),
        getDefinitions: () => this.userQuestionTool.getDefinitions(),
        getExecutionPolicy: () => ({ kind: "serial" }),
        isAvailable: () => true,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.teamWorkItemTool.execute({
          arguments: rawArguments,
          conversationId: context.conversationId,
          emit: context.emit,
          modelSelection: context.providerId === undefined
            ? undefined
            : {
                modelId: context.configuration.modelId,
                providerId: context.providerId,
                reasoning: context.reasoning ?? null,
              },
          permissionMode: context.permissionMode,
          resolveModelSelection: (override) => this.resolveWorkItemModelOverride(context, override),
          signal: context.signal,
          toolName,
        }),
        getDefinitions: () => this.teamWorkItemTool.getDefinitions(),
        getExecutionPolicy: ({ toolName }) => this.teamWorkItemTool.getExecutionPolicy(toolName),
        isAvailable: ({ conversationId, projectId }) =>
          this.isTeamWorkItemEnabledForConversation(conversationId)
          && this.teamWorkItemTool.isAvailable(conversationId, projectId),
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.agentCommunicationTool.execute({
          arguments: rawArguments,
          conversationId: context.conversationId,
          runId: context.runId,
          signal: context.signal,
          toolName,
        }),
        getDefinitions: () => this.agentCommunicationTool.getConversationReadDefinitions()
          .filter(definition => definition.name !== "get_team_context"),
        getExecutionPolicy: ({ toolName }) => this.agentCommunicationTool.getExecutionPolicy(toolName),
        isAvailable: ({ conversationId }) => conversationId !== undefined,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.agentCommunicationTool.execute({
          arguments: rawArguments, conversationId: context.conversationId, runId: context.runId,
          signal: context.signal, toolName,
        }),
        getDefinitions: () => this.agentCommunicationTool.getConversationReadDefinitions()
          .filter(definition => definition.name === "get_team_context"),
        getExecutionPolicy: ({ toolName }) => this.agentCommunicationTool.getExecutionPolicy(toolName),
        isAvailable: ({ conversationId }) => conversationId !== undefined
          && this.database.getTeamInstanceForConversation(conversationId) !== null,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.agentCommunicationTool.execute({
          arguments: rawArguments,
          conversationId: context.conversationId,
          onMessagesRead: (messageIds) => this.appendAgentMessageReadThreadLog(
            context.conversationId,
            messageIds,
          ),
          onMessageSent: (message) => this.handleAgentMessageSent(message, context.emit),
          onModelOverride: (targetIds, override) => this.applyDelegatedModelOverride({
            context,
            override,
            targetConversationIds: targetIds,
          }),
          permissionMode: context.permissionMode,
          runId: context.runId,
          signal: context.signal,
          toolName,
        }),
        getDefinitions: () => this.agentCommunicationTool.getCoordinationDefinitions()
          .filter(definition => definition.name !== "resize_team_workers" && definition.name !== "set_team_collaboration_plan"),
        getExecutionPolicy: ({ toolName }) => this.agentCommunicationTool.getExecutionPolicy(toolName),
        isAvailable: (_, role) => role !== undefined && capabilitiesForAgentRole(role).canUseAgentCommunication,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.agentCommunicationTool.execute({
          arguments: rawArguments, conversationId: context.conversationId, runId: context.runId,
          signal: context.signal, permissionMode: context.permissionMode, toolName,
        }),
        getDefinitions: () => this.agentCommunicationTool.getCoordinationDefinitions()
          .filter(definition => definition.name === "set_team_collaboration_plan"),
        getExecutionPolicy: ({ toolName }) => this.agentCommunicationTool.getExecutionPolicy(toolName),
        isAvailable: ({ conversationId }, role) => conversationId !== undefined
          && role !== undefined && capabilitiesForAgentRole(role).canManageTeamPlan
          && this.database.getRunningTeamWorkItemByExecutionTreeConversation(conversationId)?.executionConversationId === conversationId,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.agentCommunicationTool.execute({
          arguments: rawArguments, conversationId: context.conversationId, runId: context.runId,
          signal: context.signal, permissionMode: context.permissionMode, toolName,
        }),
        getDefinitions: () => this.agentCommunicationTool.getCoordinationDefinitions()
          .filter(definition => definition.name === "resize_team_workers"),
        getExecutionPolicy: ({ toolName }) => this.agentCommunicationTool.getExecutionPolicy(toolName),
        isAvailable: ({ conversationId }, role) => conversationId !== undefined
          && role !== undefined && capabilitiesForAgentRole(role).canResizeTeamWorkers
          && this.database.getTeamInstanceForConversation(conversationId) !== null,
      },
      {
        execute: ({ context, rawArguments, toolName }) => Promise.resolve(this.quickCoordinationTool.execute({
          arguments: rawArguments, conversationId: context.conversationId, runId: context.runId,
          signal: context.signal, toolName, queuePaused: this.isPendingQueuePaused(context.conversationId),
          claim: ids => {
            if (this.claimedPendingMessagesByRun.has(context.runId)) throw new Error("Arrange the claimed batch before claiming again.");
            const records = ids.map(id => this.database.getPendingMessageRecord(id));
            if (records.some(record => record.message.conversationId !== context.conversationId || record.message.deliveryMode !== "queue")) {
              throw new Error("Only pending Queue requests from this conversation can be claimed.");
            }
            // Validate every input before any of this batch can be consumed.
            for (const record of records) this.prepareConversationMessage(record.input);
            this.claimedPendingMessagesByRun.set(context.runId, ids);
            return records.map(record => record.message);
          },
        })),
        getDefinitions: () => this.quickCoordinationTool.getDefinitions(),
        getExecutionPolicy: ({ toolName }) => toolName === "list_pending_messages"
          ? { group: "read", kind: "parallel" } : { kind: "serial" },
        isAvailable: ({ conversationId }, role) => conversationId !== undefined
          && role !== undefined && capabilitiesForAgentRole(role).canManageSubagents
          && this.database.getConversation(conversationId).coordinationMode === "parallel_queue",
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.subagentTool.execute({
          arguments: rawArguments,
          conversationId: context.conversationId,
          onResultMessagesRead: (messageIds) => this.consumeAgentResultBatch(
            context.conversationId,
            context.runId,
            [...messageIds],
          ),
          end: (childConversationId) => {
            const task = this.database.endSubagent(context.conversationId, childConversationId);
            this.appendShadowThreadLog(context.conversationId, {
              payload: { task },
              type: "subagent_task_ended",
            });
            this.emit(context.emit, {
              conversation: this.database.getConversation(context.conversationId),
              type: "conversation.updated",
            });
            this.emit(context.emit, {
              conversation: this.database.getConversation(childConversationId),
              type: "conversation.updated",
            });
            return task;
          },
          signal: context.signal,
          spawn: (task, name, icon, agentId, modelOverride, projectId, taskContextId) => this.dispatchQueue.invoke(context.signal, () => this.spawnSubagent({
            agentId,
            configuration: context.configuration,
            contextCompressionConfiguration: context.contextCompressionConfiguration,
            emit: context.emit,
            icon,
            name,
            parentConversationId: context.conversationId,
            parentRunId: context.runId,
            permissionMode: context.permissionMode,
            taskContextId,
            projectId,
            providerId: context.providerId,
            reasoning: context.reasoning,
            modelOverride,
            task,
          })),
          toolName,
        }),
        getDefinitions: () => this.subagentTool.getSubagentDefinitions(),
        getExecutionPolicy: ({ toolName }) => this.subagentTool.getExecutionPolicy(toolName),
        isAvailable: (_, role) => role !== undefined && capabilitiesForAgentRole(role).canManageSubagents,
      },
      {
        execute: ({ context, rawArguments, toolName }) => this.subagentTool.execute({
          arguments: rawArguments,
          conversationId: context.conversationId,
          end: () => { throw new Error("End is unavailable on list_models."); },
          signal: context.signal,
          spawn: () => { throw new Error("Spawn is unavailable on list_models."); },
          toolName,
        }),
        getDefinitions: () => [this.subagentTool.getListModelsDefinition()],
        getExecutionPolicy: ({ toolName }) => this.subagentTool.getExecutionPolicy(toolName),
        isAvailable: (_, role) => role !== undefined
          && (capabilitiesForAgentRole(role).canManageSubagents || role === "team_lead"),
      },
      {
        execute: ({ context, rawArguments, toolName }) => {
          const taskListProposal = this.taskListTool.execute(
            toolName,
            rawArguments,
            context.conversationId,
          );
          if (taskListProposal.changed) context.onTaskListChanged(taskListProposal.taskList);
          return Promise.resolve({
            content: taskListProposal.content,
            isError: taskListProposal.isError,
            kind: "completed" as const,
          });
        },
        getDefinitions: () => this.taskListTool.getDefinitions(),
        getExecutionPolicy: ({ toolName }) => this.taskListTool.getExecutionPolicy(toolName),
        isAvailable: () => true,
      },
    ];
    if (this.attachmentTool !== null) {
      handlers.push(createAttachmentToolHandler(this.attachmentTool, this.tools));
    }
    if (this.toolOutputTool !== null) {
      handlers.push(createToolOutputToolHandler(this.toolOutputTool));
    }
    if (this.skillRuntime !== null) {
      handlers.push({
        execute: ({ context, rawArguments, toolName }) => {
          const conversation = this.database.getConversation(context.conversationId);
          const result = this.skillRuntime?.execute({
            arguments: rawArguments,
            context: this.skillRuntimeContext(
              conversation,
              context.projectId,
              [...(this.activeSkillRefsByRun.get(context.runId)?.keys() ?? [])],
            ),
            toolName,
          });
          if (result?.snapshot !== undefined) {
            const active = this.activeSkillRefsByRun.get(context.runId)
              ?? new Map<string, SkillSnapshotRef>();
            active.set(result.snapshot.id, result.snapshot);
            this.activeSkillRefsByRun.set(context.runId, active);
            if (this.progressiveToolDisclosure && this.skillRuntime !== null) {
              const workspace = this.resolveConversationWorkspace(conversation);
              const role = this.toolRole(conversation);
              const skillCtx = this.skillRuntimeContext(conversation, context.projectId);
              const entry = this.skillRuntime.getCatalog(skillCtx).find((item) => item.id === result.snapshot?.id);
              this.toolDisclosure.activateForSkill({
                allDefinitions: this.toolHandlers.getDefinitions({
                  conversationId: context.conversationId,
                  providerId: context.providerId,
                  projectId: workspace?.id,
                }),
                conversationId: context.conversationId,
                pluginDescriptors: this.toolPluginIndex.listDeferredToolkits(role, {
                  conversationId: context.conversationId,
                  providerId: context.providerId,
                  projectId: workspace?.id,
                }),
                role,
                skillKeys: [result.snapshot.id, ...(entry === undefined ? [] : [entry.name])],
              });
            }
          }
          if (result?.kind === "approved_action") return Promise.resolve(result);
          return Promise.resolve({
            content: result?.content ?? "Skill Runtime is unavailable.",
            isError: result?.isError ?? true,
            kind: "completed" as const,
          });
        },
        getDefinitions: () => this.skillRuntime?.getDefinitions() ?? [],
        getExecutionPolicy: ({ toolName }) => {
          if (this.skillRuntime === null) throw new Error("Skill Runtime is unavailable.");
          return this.skillRuntime.getExecutionPolicy(toolName);
        },
        isAvailable: () => true,
      });
    }
    if (this.imageGenerationTool !== null) {
      handlers.push({
        getDefinitions: context => this.imageGenerationTool?.getDefinitions(context.providerId) ?? [],
        isAvailable: () => true,
        getExecutionPolicy: () => ({ kind: "serial" }),
        execute: ({ context, rawArguments }) => {
          const images: ConversationAttachment[] = [];
          const result = this.imageGenerationTool?.prepare(rawArguments, context.conversationId, context.providerId ?? null, context.signal, async (image, metadata) => {
            const identity = { runId: context.runId, callId: String(context.toolCallId) };
            const tool = this.toolCallLedger.getStarted(identity);
            if (tool === undefined || this.attachments === null) throw new Error("生图调用已失效。");
            const attachment = await this.attachments.saveGeneratedImage(context.conversationId, tool.id, image);
            images.push(attachment);
            const progress = { ...tool, result: JSON.stringify({ ok: true, value: { ...metadata, images, count: images.length,
              readPaths: images.map(saved => `attachments/${path.basename(this.attachments!.resolveThreadLogPaths(saved).storedPath)}`) } }) };
            this.toolCallLedger.rememberStarted(identity, progress);
            this.persistRuntimeActivity(progress, context.emit);
            return attachment;
          });
          if (result === undefined) throw new Error("生图工具不可用。");
          return Promise.resolve(result);
        },
      });
    }
    handlers.push(...createWorkspaceToolHandlers({
      browserToolPlugin: this.toolPluginIndex.hasPlugin("builtin.browser") ? null : this.browserToolPlugin,
      computerUseTool: this.toolPluginIndex.hasPlugin("builtin.computer-use") ? null : this.computerUseTool,
      tools: this.tools,
      webSearchTool: this.webSearchTool,
      workspaceTerminalTool: this.toolPluginIndex.hasPlugin("builtin.terminal") ? null : this.workspaceTerminalTool,
    }));
    handlers.push(...this.toolPlugins.map((plugin) => toToolHandler(plugin)));
    if (this.progressiveToolDisclosure) {
      handlers.push(this.createToolDisclosureHandler());
    }
    return new ToolHandlerRegistry(handlers, (context) => {
      if (context.conversationId === undefined) return { allowed: null };
      const role = this.toolRole(this.database.getConversation(context.conversationId));
      const allowed = resolveAllowedToolsForRole(role, this.toolPluginIndex.allowedToolNamesForRole(role, context));
      return { allowed, role };
    });
  }

  public sendMessage(
    rawInput: SendConversationMessageInput,
    emit: RunEventEmitter,
    options?: SendMessageOptions,
  ): ConversationMessageSubmission {
    if (this.stoppingRuns) throw new Error("Agent execution is stopping.");
    const input = sendConversationMessageInputSchema.parse(rawInput);
    this.eventProjector?.ensureConversationHistoryProjected(input.conversationId);
    const conversation = this.database.getConversation(input.conversationId);
    if (
      conversation.teamWorkItemId !== null
      && options?.allowManagedTeamWorkItemExecution !== true
    ) {
      throw new Error("Managed Team WorkItem conversations can only be continued through their WorkItem lifecycle.");
    }
    if (conversation.subagentTaskStatus === "ended") {
      throw new Error("This Subagent has ended and its conversation is read-only.");
    }
    const updatedConversation = this.bindMessageAgent(input.conversationId, input.agent);
    if (updatedConversation && conversation.activeRunId !== null && updatedConversation.agentId !== conversation.agentId) {
      this.emit(emit, { type: "conversation.updated", conversation: updatedConversation });
    }
    (this.conversationLifecycle ?? this.database)
      .setConversationPermissionMode(input.conversationId, input.permissionMode ?? conversation.permissionMode ?? DEFAULT_PERMISSION_MODE);
    const preparedBase = this.prepareConversationMessage(input);
    const prepared = conversation.lastRunStatus === "failed" || conversation.lastRunStatus === "cancelled"
      ? { ...preparedBase, modelInputContent: supersedeFailedRunModelContent(preparedBase.modelInputContent) }
      : preparedBase;
    this.setExecutionPaused(input.conversationId, false);
    if (!this.pendingQueuePaused.has(input.conversationId)
      && this.database.listPendingMessages(input.conversationId).length === 0) {
      this.pendingQueuePaused.set(input.conversationId, false);
    }
    if (conversation.activeRunId !== null) {
      const pendingInput = {
        ...input,
        deliveryMode: input.deliveryMode ?? "queue" as const,
      };
      const pendingMessage = this.threadLog !== null && this.eventProjector !== null
        ? (() => {
            const preparedPending = this.database.preparePendingMessage(pendingInput);
            this.appendWriteAheadPendingMessages(input.conversationId, [
              ...this.database.listPendingMessageRecords(input.conversationId),
              preparedPending,
            ], options?.questionAnswerId);
            return preparedPending.message;
          })()
        : this.database.enqueuePendingMessage(pendingInput);
      if (this.threadLog === null || this.eventProjector === null) {
        this.appendPendingMessagesThreadLog(input.conversationId);
      }
      this.emitPendingMessages(input.conversationId, emit);
      if (options?.questionAnswerId !== undefined && (this.threadLog === null || this.eventProjector === null)) {
        this.database.applyUserQuestionProjectionEvent(input.conversationId, { type: "pending_messages_updated", payload: { questionAnswerId: options.questionAnswerId } });
      }
      this.notifyPendingInput(conversation, pendingInput.deliveryMode);
      return { kind: "pending", pendingMessage };
    }

    const creation = this.startPreparedRun(
      prepared,
      emit,
      undefined,
      options?.beforeRunScheduled,
      options?.titleOverride,
      options?.questionAnswerId,
    );
    return {
      kind: "started",
      runId: creation.runId,
      userMessage: creation.userMessage
    };
  }

  public async replaceLatestMessage(
    rawInput: ReplaceLatestConversationMessageInput,
    emit: RunEventEmitter,
  ): Promise<RunAccepted> {
    if (this.stoppingRuns) throw new Error("Agent execution is stopping.");
    const input = replaceLatestConversationMessageInputSchema.parse(rawInput);
    this.eventProjector?.ensureConversationHistoryProjected(input.conversationId);
    const conversation = this.database.getConversation(input.conversationId);
    if (conversation.teamWorkItemId !== null) {
      throw new Error("Managed Team WorkItem conversations cannot be edited outside their WorkItem lifecycle.");
    }
    if (conversation.subagentTaskStatus === "ended") {
      throw new Error("This Subagent has ended and its conversation is read-only.");
    }
    this.bindMessageAgent(input.conversationId, input.agent);
    (this.conversationLifecycle ?? this.database)
      .setConversationPermissionMode(
        input.conversationId,
        input.permissionMode ?? conversation.permissionMode ?? DEFAULT_PERMISSION_MODE,
      );
    let source = this.database.getLatestUserMessageReplacementSource(
      input.conversationId,
      input.messageId,
    );
    const sourceRunId = source.message.runId;
    if (sourceRunId === null) {
      throw new Error("The selected user message is not associated with a run.");
    }
    if (conversation.activeRunId !== null && conversation.activeRunId !== sourceRunId) {
      throw new Error("Another run is active; wait for it to finish before editing this message.");
    }
    const activeRun = this.runCoordinator.get(sourceRunId);
    if (activeRun !== undefined) {
      this.runCoordinator.markReplacing(sourceRunId);
      this.cancelSingleRun(sourceRunId);
      await activeRun.finished;
      if (this.stoppingRuns) throw new Error("Agent execution is stopping.");
      source = this.database.getLatestUserMessageReplacementSource(
        input.conversationId,
        input.messageId,
      );
    } else if (conversation.activeRunId !== null) {
      throw new Error("The active run cannot be replaced until runtime recovery completes.");
    }

    const { messageId, ...messageInput } = input;
    const attachmentIds = input.attachmentIds
      ?? source.message.attachments.map((attachment) => attachment.id);
    const sendInput: SendConversationMessageInput = {
      ...messageInput,
      attachmentIds,
    };
    const initialPrepared = this.prepareConversationMessage(sendInput);
    const preserveStoredReferences = input.referencedConversationIds === undefined
      && input.referencedProjectPaths === undefined
      && input.teamCollaborationInstanceId === undefined;
    const modelInputContent = preserveStoredReferences
      ? replaceStoredVisibleMessageContent(source, input.content)
      : initialPrepared.modelInputContent;
    this.assertAttachmentTurnFitsContext(
      sendInput,
      initialPrepared.configuration,
      initialPrepared.contextCompressionConfiguration,
      initialPrepared.permissionMode,
      modelInputContent,
    );
    const prepared = { ...initialPrepared, modelInputContent };
    this.syncActiveTeamCollaboration(input.conversationId, input.teamCollaborationInstanceId);
    const executionSnapshot = createRunExecutionSnapshot({
      configuration: prepared.configuration,
      contextCompressionConfiguration: prepared.contextCompressionConfiguration,
      permissionMode: prepared.permissionMode,
      plugins: this.enabledPluginSnapshots(),
      providerId: prepared.input.providerId,
      reasoning: prepared.reasoning,
      toolDefinitions: this.toolDefinitionsForConversation(input.conversationId),
    });
    const useWriteAheadRun = this.threadLog !== null && this.eventProjector !== null;
    const creation = useWriteAheadRun
      ? (() => {
          const replacement = this.database.prepareLatestUserMessageReplacement({
            attachmentIds,
            content: input.content,
            conversationId: input.conversationId,
            executionSnapshot,
            messageId,
            modelContent: prepared.modelInputContent,
            modelId: prepared.configuration.modelId,
          });
          this.appendWriteAheadThreadLog(input.conversationId, {
            payload: {
              attachmentIds: replacement.userMessage.attachments.map((attachment) => attachment.id),
              content: replacement.userMessage.content,
              createdAt: replacement.runCreatedAt,
              executionSnapshot,
              message: replacement.userMessage,
              messageId: replacement.userMessage.id,
              modelContent: replacement.modelContent,
              modelId: replacement.modelId,
              permissionMode: prepared.permissionMode,
              previousRunId: replacement.previousRunId,
              runId: replacement.runId,
              title: replacement.nextTitle,
            },
            type: "run_replaced",
          });
          return {
            conversation: this.database.getConversation(input.conversationId),
            runId: replacement.runId,
            userMessage: replacement.userMessage,
          };
        })()
      : this.database.replaceLatestUserMessage({
          attachmentIds,
          content: input.content,
          conversationId: input.conversationId,
          executionSnapshot,
          messageId,
          modelContent: prepared.modelInputContent,
          modelId: prepared.configuration.modelId,
        });
    if (!useWriteAheadRun) {
      this.appendShadowThreadLog(input.conversationId, {
        payload: {
          replacementRunId: creation.runId,
          runId: sourceRunId,
        },
        type: "run_superseded",
      });
      this.appendShadowThreadLog(input.conversationId, {
        payload: {
          attachmentIds: creation.userMessage.attachments.map((attachment) => attachment.id),
          content: creation.userMessage.content,
          messageId: creation.userMessage.id,
          message: creation.userMessage,
          modelContent: prepared.modelInputContent,
          previousRunId: sourceRunId,
          runId: creation.runId,
        },
        type: "user_message_replaced",
      });
      this.appendShadowThreadLog(input.conversationId, {
        payload: {
          createdAt: creation.userMessage.createdAt,
          executionSnapshot,
          modelId: prepared.configuration.modelId,
          permissionMode: prepared.permissionMode,
          runId: creation.runId,
        },
        type: "run_created",
      });
    }
    return this.schedulePreparedRun(creation, prepared, emit);
  }

  public listPendingMessages(conversationId: string): ConversationPendingMessage[] {
    return this.database.listPendingMessages(conversationId);
  }

  public isPendingQueuePaused(conversationId: string): boolean {
    this.database.getConversation(conversationId);
    return this.pendingQueuePaused.get(conversationId)
      ?? this.database.listPendingMessages(conversationId).length > 0;
  }

  public setPendingQueuePaused(conversationId: string, paused: boolean, emit: RunEventEmitter): boolean {
    this.database.getConversation(conversationId);
    this.pendingQueuePaused.set(conversationId, paused);
    this.emitPendingMessages(conversationId, emit);
    // Resume arms future completion; it never starts a run by itself.
    return paused;
  }

  // An unconsumed steer belongs to the interrupted run. Keep it editable in
  // the paused queue instead of injecting it into the next unrelated task.
  private pauseInterruptedQueue(conversationId: string, emit: RunEventEmitter): void {
    if (this.database.getNextPendingMessageRecord(conversationId)?.message.deliveryMode === "steer") {
      if (this.threadLog !== null && this.eventProjector !== null) {
        const pending = this.database.listPendingMessageRecords(conversationId).map(record =>
          record.message.deliveryMode !== "steer" ? record : {
            input: { ...record.input, deliveryMode: "queue" as const },
            message: { ...record.message, deliveryMode: "queue" as const },
          });
        this.appendWriteAheadPendingMessages(conversationId, pending);
      } else {
        this.database.returnPendingSteersToQueue(conversationId);
        this.appendPendingMessagesThreadLog(conversationId);
      }
    }
    this.setPendingQueuePaused(conversationId, true, emit);
  }

  private notifyPendingInput(conversation: ConversationSummary, mode: "queue" | "steer"): void {
    this.subagentTool.interruptWait(conversation.id);
    if (mode === "steer"
      || (conversation.coordinationMode === "parallel_queue" && !this.isPendingQueuePaused(conversation.id))) {
      this.agentCommunicationTool.interruptWait(conversation.id);
    }
  }

  public promotePendingMessage(
    pendingMessageId: string,
    emit: RunEventEmitter
  ): ConversationPendingMessage[] {
    const record = this.database.getPendingMessageRecord(pendingMessageId);
    const conversationId = record.message.conversationId;
    if (this.threadLog !== null && this.eventProjector !== null) {
      const snapshot = this.database.listPendingMessageRecords(conversationId).map((candidate) =>
        candidate.message.id !== pendingMessageId
          ? candidate
          : {
              input: { ...candidate.input, deliveryMode: "steer" as const },
              message: { ...candidate.message, deliveryMode: "steer" as const },
            },
      );
      this.appendWriteAheadPendingMessages(conversationId, snapshot);
    } else {
      this.database.promotePendingMessage(pendingMessageId);
      this.appendPendingMessagesThreadLog(conversationId);
    }
    this.emitPendingMessages(conversationId, emit);
    const conversation = this.database.getConversation(conversationId);
    if (conversation.activeRunId === null) {
      this.setExecutionPaused(conversationId, false);
      this.startNextPendingRun(conversationId, emit, true);
    } else {
      this.notifyPendingInput(conversation, "steer");
    }
    return this.database.listPendingMessages(conversationId);
  }

  public updatePendingMessage(
    pendingMessageId: string,
    content: string,
    emit: RunEventEmitter
  ): ConversationPendingMessage[] {
    const record = this.database.getPendingMessageRecord(pendingMessageId);
    const conversationId = record.message.conversationId;
    if (this.threadLog !== null && this.eventProjector !== null) {
      const snapshot = this.database.listPendingMessageRecords(conversationId).map((candidate) => {
        if (candidate.message.id !== pendingMessageId) return candidate;
        const input = sendConversationMessageInputSchema.parse({ ...candidate.input, content });
        return { input, message: { ...candidate.message, content } };
      });
      this.appendWriteAheadPendingMessages(conversationId, snapshot);
    } else {
      this.database.updatePendingMessage(pendingMessageId, content);
      this.appendPendingMessagesThreadLog(conversationId);
    }
    this.emitPendingMessages(conversationId, emit);
    return this.database.listPendingMessages(conversationId);
  }

  public reorderPendingMessages(
    conversationId: string,
    pendingMessageIds: readonly string[],
    emit: RunEventEmitter
  ) {
    if (this.threadLog !== null && this.eventProjector !== null) {
      const current = this.database.listPendingMessageRecords(conversationId);
      if (
        current.length !== pendingMessageIds.length
        || current.some((message) => !pendingMessageIds.includes(message.message.id))
        || new Set(pendingMessageIds).size !== pendingMessageIds.length
      ) {
        throw new Error("Pending message reorder must include the complete queue.");
      }
      const byId = new Map(current.map((message) => [message.message.id, message]));
      const snapshot = pendingMessageIds.map((id) => {
        const message = byId.get(id);
        if (message === undefined) throw new Error("Pending message reorder references an unknown message.");
        return message;
      });
      this.appendWriteAheadPendingMessages(conversationId, snapshot);
    } else {
      this.database.reorderPendingMessages(conversationId, pendingMessageIds);
      this.appendPendingMessagesThreadLog(conversationId);
    }
    this.emitPendingMessages(conversationId, emit);
    return this.database.listPendingMessages(conversationId);
  }

  public handoffToSideConversation(
    parentId: string, source: NonNullable<import("@agent/protocol").ForkConversationInput["handoff"]>,
    fork: () => ConversationSummary, emit: RunEventEmitter,
  ): ConversationSummary {
    return startSideHandoff(this.database, parentId, source, fork, this, id => {
      if ([...this.claimedPendingMessagesByRun.values()].some(ids => ids.includes(id))) {
        throw new Error("该消息已被主对话领取。");
      }
      this.withdrawPendingMessage(id, emit);
      void this.cleanupWithdrawnAttachments(id);
    }, (taskList, runId) => {
      this.appendShadowThreadLog(parentId, { payload: { taskList }, type: "task_list_updated" });
      this.emit(emit, { conversationId: parentId, runId, taskList, type: "task_list.updated" });
    }, message => this.handleAgentMessageSent(message, emit), emit, error =>
      reportMainError(toMainAgentError(error, { operation: "conversation.handoff.notify" }), error));
  }

  public async deletePendingMessage(
    pendingMessageId: string,
    emit: RunEventEmitter
  ): Promise<ConversationPendingMessage[]> {
    const conversationId = this.withdrawPendingMessage(pendingMessageId, emit);
    await this.cleanupWithdrawnAttachments(pendingMessageId);
    return this.database.listPendingMessages(conversationId);
  }

  private withdrawPendingMessage(pendingMessageId: string, emit: RunEventEmitter): string {
    const conversationId = this.database.getPendingMessageRecord(
      pendingMessageId
    ).message.conversationId;
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(conversationId, {
        payload: { pendingMessageId, writeAhead: true },
        type: "pending_message_cancelled",
      });
    } else {
      this.database.deletePendingMessage(pendingMessageId);
      this.appendPendingMessagesThreadLog(conversationId);
    }
    this.emitPendingMessages(conversationId, emit);
    return conversationId;
  }

  private async cleanupWithdrawnAttachments(pendingMessageId: string): Promise<void> {
    if (this.attachments !== null) {
      try {
        await this.attachments.cleanupCancelledPendingMessageAttachments(pendingMessageId);
      } catch (error) {
        console.error("Cancelled pending-message attachments will be cleaned up after restart.", error);
      }
    }
  }

  public resumePendingMessages(emit: RunEventEmitter): void {
    if (this.stoppingRuns) return;
    for (const id of this.database.collaboration.recoveryConversationIds()) {
      if (this.database.hasConversation(id)) this.eventProjector?.ensureConversationHistoryProjected(id);
    }
    this.database.collaboration.recoverDeliveries();
    this.deliverTeamChatReceipts(emit, undefined, true);
    this.userQuestions.resumeUndelivered(emit, (error) => reportMainError(toMainAgentError(error, { operation: "user_question.resume" }), error));
    for (const recovery of this.database.listAgentReplyRecoveries()) {
      this.eventProjector?.ensureConversationHistoryProjected(recovery.trigger.conversationId);
      const run = this.database.getConversationRunOutcome(recovery.trigger.conversationId, recovery.runId);
      if (run === null || run.status === "queued" || run.status === "running") continue;
      this.trackAgentMessagesForReply(recovery.runId, [recovery.trigger]);
      this.finishRunAndNotifyAgentSenders({ conversationId: recovery.trigger.conversationId, runId: recovery.runId,
        status: run.status, result: run.result, error: run.error, emit });
    }
    for (const recovery of this.database.listQueuedRunRecoveries()) {
      try {
        if (this.database.isConversationExecutionPaused(recovery.conversationId)) {
          this.completeRunAndNotifySubagent({ conversationId: recovery.conversationId, runId: recovery.runId,
            status: "cancelled", result: null, assistant: null, error: "用户已停止此对话，待执行任务不自动恢复。", emit });
          continue;
        }
        this.resumeQueuedRun(recovery, emit);
      } catch (error) {
        const agentError = toMainAgentError(error, {
          operation: "agent.run.resume",
        });
        reportMainError(agentError, error);
        try {
          this.database.finishRun(recovery.runId, "failed", agentError.message);
        } catch (finishError) {
          reportMainError(
            toMainAgentError(finishError, { operation: "agent.run.resume.finish" }),
            finishError,
          );
        }
      }
    }
    for (const task of this.database.listUndeliveredSubagentTasks()) {
      this.eventProjector?.ensureConversationHistoryProjected(task.childConversationId);
      const message = this.database.deliverSubagentTaskResult(task.id, task.status === "completed");
      if (message === null) continue;
      this.agentCommunicationTool.notifyMessage(message);
      this.handleAgentMessageSent(message, emit);
    }
    for (const conversationId of this.database.listConversationIdsWithPendingMessages()) {
      this.pauseInterruptedQueue(conversationId, emit);
    }
    for (const conversationId of this.database.listConversationIdsWithUnreadAgentMessages()) {
      this.startUnreadAgentMessageRun(conversationId, 0, emit);
    }
  }

  private resumeQueuedRun(recovery: QueuedRunRecovery, emit: RunEventEmitter): void {
    const snapshot = recovery.executionSnapshot;
    if (snapshot === null) {
      throw new Error("Queued Run 缺少执行快照，无法安全恢复；请重新发送该消息。");
    }
    if (snapshot.modelId !== recovery.modelId) {
      throw new Error("Queued Run 的模型快照与 Run 记录不一致，无法安全恢复。");
    }
    const currentConfiguration = this.credentials.getConfiguration(
      snapshot.providerId ?? undefined,
      snapshot.modelId,
    );
    assertRunConfigurationMatchesSnapshot(currentConfiguration, snapshot);
    assertRunToolManifestMatchesSnapshot(
      this.toolDefinitionsForConversation(recovery.conversationId),
      snapshot,
    );
    const configuration: ModelConfiguration = {
      ...currentConfiguration,
      apiFormat: snapshot.apiFormat,
      baseUrl: snapshot.baseUrl,
      contextCompression: structuredClone(snapshot.contextCompressionConfiguration),
      modelId: snapshot.modelId,
      reasoningOptions: structuredClone(snapshot.reasoningOptions),
      ...(snapshot.contextWindow === null ? {} : { contextWindow: snapshot.contextWindow }),
    };
    const preparedInput: SendConversationMessageInput = {
      ...(snapshot.inputSource === undefined ? {} : { inputSource: snapshot.inputSource }),
      attachmentIds: recovery.attachmentIds,
      content: recovery.content,
      conversationId: recovery.conversationId,
      modelId: snapshot.modelId,
      permissionMode: snapshot.permissionMode,
      ...(snapshot.providerId === null ? {} : { providerId: snapshot.providerId }),
      ...(snapshot.reasoning === null ? {} : { reasoning: structuredClone(snapshot.reasoning) }),
    };
    const prepared: PreparedConversationMessage = {
      contextCompressionConfiguration: structuredClone(snapshot.contextCompressionConfiguration),
      configuration,
      input: preparedInput,
      modelInputContent: recovery.content,
      permissionMode: snapshot.permissionMode,
      reasoning: snapshot.reasoning === null ? undefined : structuredClone(snapshot.reasoning),
    };
    this.assertAttachmentTurnFitsContext(
      preparedInput,
      configuration,
      prepared.contextCompressionConfiguration,
      prepared.permissionMode,
      prepared.modelInputContent,
    );
    this.scheduleExistingRun(recovery.runId, recovery.conversationId, prepared, emit);
  }

  private prepareConversationMessage(
    input: SendConversationMessageInput
  ): PreparedConversationMessage {
    const conversation = this.database.getConversation(input.conversationId);
    const selection = conversation.modelSelection;
    if (input.providerId === undefined && input.modelId === undefined && selection !== null) {
      input = { ...input, providerId: selection.providerId, modelId: selection.modelId,
        ...(input.reasoning === undefined && selection.reasoning !== null ? { reasoning: selection.reasoning } : {}) };
    }
    const storedConfiguration = this.credentials.getConfiguration(
      input.providerId,
      input.modelId
    );
    if (isImageGenerationModel(storedConfiguration)) throw new Error("生图模型不能作为对话模型，请选用对话模型并通过 imagegen 技能生成图片。");
    if (!isChatModel(storedConfiguration)) throw new Error("语音模型不能作为对话模型，请在「设置 → 语音通话」中选择使用。");
    const configuration = {
      ...storedConfiguration,
      modelId: input.modelId ?? storedConfiguration.modelId
    };
    const permissionMode = input.permissionMode ?? conversation.permissionMode ?? DEFAULT_PERMISSION_MODE;
    const reasoning = resolveConfiguredReasoning(input.reasoning, configuration);
    const contextCompressionConfiguration = structuredClone(
      resolveContextCompressionConfiguration(
        configuration,
        this.contextCompression.getConfiguration()
      )
    );
    const compressionThresholdTokens = resolveContextCompressionThresholdTokens(
      contextCompressionConfiguration,
      configuration.contextWindow ?? 0,
    );
    const references = buildConversationReferenceBundle({
      budgetTokens: resolveConversationReferenceBudget(compressionThresholdTokens),
      currentConversationId: input.conversationId,
      database: this.referenceHistory,
      query: input.content,
      referencedConversationIds: input.referencedConversationIds ?? [],
    });
    const projectFileReferences = this.projectFileReferenceContent(
      input.conversationId,
      input.referencedProjectPaths ?? [],
    );
    const teamCollaborationDirective = this.teamCollaborationDirective(
      conversation,
      input.teamCollaborationInstanceId,
    );
    const modelInputContent = [
      input.content,
      references.content,
      projectFileReferences,
      teamCollaborationDirective,
    ].filter((content) => content.length > 0).join("\n\n");
    this.assertAttachmentTurnFitsContext(
      input,
      configuration,
      contextCompressionConfiguration,
      permissionMode,
      modelInputContent,
    );
    return {
      configuration,
      contextCompressionConfiguration,
      input,
      modelInputContent,
      permissionMode,
      reasoning
    };
  }

  private startPreparedRun(
    prepared: PreparedConversationMessage,
    emit: RunEventEmitter,
    pendingMessageId?: string,
    beforeRunScheduled?: (accepted: RunAccepted) => void,
    titleOverride?: string,
    questionAnswerId?: string,
  ): RunAccepted {
    if (this.stoppingRuns) throw new Error("Agent execution is stopping.");
    const { configuration, input } = prepared;
    const original = this.titleGenerator === null ? null : this.database.getConversation(input.conversationId);
    const shouldName = original !== null && original.threadKind === "agent" && original.parentConversationId === null
      && original.teamId === null && original.coordinationTeamInstanceId === undefined && titleOverride === undefined
      && pendingMessageId === undefined && input.content.trim().length > 0 && /^新会话(?: \d+)?$/u.test(original.title)
      && this.database.countUserMessages(original.id) === 0;
    this.syncActiveTeamCollaboration(input.conversationId, input.teamCollaborationInstanceId);
    const executionSnapshot = createRunExecutionSnapshot({
      configuration,
      contextCompressionConfiguration: prepared.contextCompressionConfiguration,
      inputSource: input.inputSource,
      permissionMode: prepared.permissionMode,
      plugins: this.enabledPluginSnapshots(),
      providerId: input.providerId,
      reasoning: prepared.reasoning,
      toolDefinitions: this.toolDefinitionsForConversation(input.conversationId),
    });
    const creation = this.threadLog !== null
      && this.eventProjector !== null
      ? (() => {
          const queued = pendingMessageId === undefined
            ? this.database.prepareRunWithUserMessage(
                input.conversationId,
                input.content,
                configuration.modelId,
                input.attachmentIds ?? [],
                prepared.modelInputContent,
                executionSnapshot,
                titleOverride,
              )
            : this.database.prepareRunFromPendingMessage(
                pendingMessageId,
                configuration.modelId,
                prepared.modelInputContent,
                executionSnapshot,
              );
          this.appendWriteAheadThreadLog(input.conversationId, {
            payload: {
              attachmentIds: queued.userMessage.attachments.map((attachment) => attachment.id),
              content: queued.userMessage.content,
              createdAt: queued.runCreatedAt,
              executionSnapshot,
              message: queued.userMessage,
              messageId: queued.userMessage.id,
              modelContent: queued.modelContent,
              modelId: queued.modelId,
              permissionMode: prepared.permissionMode,
              runId: queued.runId,
              title: queued.nextTitle,
              ...(questionAnswerId === undefined ? {} : { questionAnswerId }),
              ...(queued.pendingMessageId === null
                ? {}
                : { pendingMessageId: queued.pendingMessageId }),
            },
            type: "run_queued",
          });
          return {
            conversation: this.database.getConversation(input.conversationId),
            runId: queued.runId,
            userMessage: queued.userMessage,
          };
        })()
      : pendingMessageId === undefined
        ? this.database.createRunWithUserMessage(
            input.conversationId,
            input.content,
            configuration.modelId,
            input.attachmentIds ?? [],
            prepared.modelInputContent,
            executionSnapshot,
            titleOverride,
          )
        : this.database.createRunFromPendingMessage(
            pendingMessageId,
            configuration.modelId,
            prepared.modelInputContent,
            executionSnapshot,
          );
    if (questionAnswerId !== undefined && (this.threadLog === null || this.eventProjector === null)) {
      this.database.applyUserQuestionProjectionEvent(input.conversationId, { type: "run_queued", payload: { questionAnswerId } });
    }
    if (pendingMessageId !== undefined) {
      this.database.collaboration.bindInput(pendingMessageId, creation.runId, creation.userMessage.id);
      this.appendPendingMessagesThreadLog(creation.conversation.id);
    }
    if (this.threadLog === null || this.eventProjector === null) {
      this.appendShadowThreadLog(creation.conversation.id, {
        payload: {
          attachmentIds: creation.userMessage.attachments.map((attachment) => attachment.id),
          content: creation.userMessage.content,
          messageId: creation.userMessage.id,
          message: creation.userMessage,
          modelContent: prepared.modelInputContent,
          runId: creation.runId,
        },
        type: "user_message",
      });
      this.appendShadowThreadLog(creation.conversation.id, {
        payload: {
          createdAt: creation.userMessage.createdAt,
          executionSnapshot,
          modelId: configuration.modelId,
          permissionMode: prepared.permissionMode,
          runId: creation.runId,
        },
        type: "run_created",
      });
    }
    const accepted = { runId: creation.runId, userMessage: creation.userMessage };
    try {
      beforeRunScheduled?.(accepted);
    } catch (error) {
      this.database.finishRun(creation.runId, "cancelled", "Run scheduling was rejected.");
      throw error;
    }
    const scheduled = this.schedulePreparedRun(creation, prepared, emit);
    if (shouldName) this.generateConversationTitle(creation.conversation, prepared, emit);
    return scheduled;
  }

  private generateConversationTitle(conversation: ConversationSummary, prepared: PreparedConversationMessage, emit: RunEventEmitter): void {
    const generator = this.titleGenerator;
    if (generator === null) return;
    const controller = new AbortController();
    const finished = Promise.resolve().then(() => generator.generate({ conversationId: conversation.id,
      content: prepared.input.content, configuration: prepared.configuration, signal: controller.signal,
    })).then(title => {
      if (controller.signal.aborted || this.stoppingRuns || !this.database.hasConversation(conversation.id)) return;
      const current = this.database.getConversation(conversation.id);
      if (current.isArchived || current.title !== conversation.title) return;
      const updated = (this.conversationLifecycle ?? this.database).renameConversation(conversation.id, title);
      this.emit(emit, { type: "conversation.updated", conversation: updated });
    }).catch(error => {
      if (!controller.signal.aborted) reportMainError(toMainAgentError(error, { operation: "conversation.title.generate" }), error);
    }).finally(() => { this.titleJobs.delete(conversation.id); });
    this.titleJobs.set(conversation.id, { controller, finished });
  }

  private schedulePreparedRun(
    creation: RunAccepted & { conversation: ConversationSummary },
    prepared: PreparedConversationMessage,
    emit: RunEventEmitter,
  ): RunAccepted {
    this.scheduleExistingRun(
      creation.runId,
      prepared.input.conversationId,
      prepared,
      emit,
      explicitApplicationOpen(prepared.input) ?? (
        this.computerUseTool !== null && this.toolRole(creation.conversation) === "conversation"
          && isExplicitApplicationRetry(prepared.input)
          ? resolveApplicationOpenRetry(
            this.database.listTimelinePage({ conversationId: creation.conversation.id, limit: APPLICATION_RETRY_HISTORY_LIMIT }).items,
            creation.userMessage,
            (runId, message) => {
              if (this.database.getConversationRunOutcome(message.conversationId, runId)?.status !== "completed") return false;
              const inputs = this.database.listContextMessagesForRun(runId, message.conversationId)
                .filter((item) => item.role === "user");
              return inputs.length === 1 && inputs[0]?.content === message.content;
            },
          ) : undefined
      ),
    );
    return { runId: creation.runId, userMessage: creation.userMessage };
  }

  private scheduleExistingRun(
    runId: string,
    conversationId: string,
    prepared: PreparedConversationMessage,
    emit: RunEventEmitter,
    applicationOpen?: ApplicationOpenIntent,
  ): void {
    const { configuration, contextCompressionConfiguration, input } = prepared;
    const start = (): void => {
      this.runCoordinator.schedule(runId, conversationId, controller => this.executeRun(
        runId, conversationId, input.providerId, configuration, contextCompressionConfiguration,
        prepared.permissionMode, prepared.reasoning, input.content, controller, emit, applicationOpen,
      ));
      this.agentMessageDepthByRun.set(runId, this.agentMessageDepthByRun.get(runId)
        ?? Math.max(0, ...this.database.collaboration.assignedRunMessages(runId).map(message => message.depth)));
    };
    const previous = this.runCoordinator.getActiveForConversation(conversationId);
    if (previous === undefined) {
      start();
    } else if (this.runCoordinator.get(runId) !== previous) {
      // The new Run is already durably queued. The preceding Run still owns plugin/checkpoint cleanup.
      void previous.finished.then(() => {
        if (this.stoppingRuns || !this.database.isOpen() || !this.database.hasConversation(conversationId)) return;
        if (this.database.getConversation(conversationId).activeRunId === runId && this.runCoordinator.get(runId) === undefined) {
          start();
        }
      });
    }
    if (!this.database.isConversationFork(conversationId)) {
      this.emit(emit, {
        conversation: this.database.getConversation(conversationId),
        type: "conversation.updated"
      });
    }
  }

  private bindMessageAgent(conversationId: string, requested: ConversationAgentBinding | undefined): ConversationSummary | undefined {
    const binding = this.companionBindingFor?.(conversationId) ?? requested;
    return binding === undefined ? undefined
      : (this.conversationLifecycle ?? this.database).bindConversationAgent(conversationId, binding);
  }

  private startNextPendingRun(conversationId: string, emit: RunEventEmitter, explicitlyRequested = false): void {
    if (this.stoppingRuns) return;
    if (this.database.isConversationExecutionPaused(conversationId)) return;
    if (!explicitlyRequested && this.isPendingQueuePaused(conversationId)) return;
    this.eventProjector?.ensureConversationHistoryProjected(conversationId);
    const conversation = this.database.getConversation(conversationId);
    if (
      conversation.activeRunId !== null
      || this.database.isTeamWorkItemExecutionTreeConversation(conversationId)
    ) return;
    const record = this.database.getNextPendingMessageRecord(conversationId);
    if (record === null) return;
    try {
      this.bindMessageAgent(conversationId, record.input.agent);
      const prepared = this.prepareConversationMessage(record.input);
      const accepted = this.startPreparedRun(prepared, emit, record.message.id);
      this.emitPendingMessages(conversationId, emit, [accepted.userMessage]);
    } catch (error) {
      const agentError = toMainAgentError(error, {
        operation: "agent.pending_message.start"
      });
      this.pauseInterruptedQueue(conversationId, emit);
      reportMainError(agentError, error);
    }
  }

  private consumePendingSteerMessages(
    conversationId: string,
    runId: string,
    messages: ModelMessage[],
    imageMessages: ModelMessage[],
    emit: RunEventEmitter
  ): boolean {
    const coordinating = this.database.getConversation(conversationId).coordinationMode === "parallel_queue";
    const claimedIds = new Set(this.claimedPendingMessagesByRun.get(runId) ?? []);
    this.claimedPendingMessagesByRun.delete(runId);
    const records = [
      ...this.database.listPendingMessageRecords(conversationId, "steer"),
      ...(coordinating && !this.isPendingQueuePaused(conversationId)
        ? this.database.listPendingMessageRecords(conversationId, "queue").filter(record => claimedIds.has(record.message.id)) : []),
    ];
    if (records.length === 0) return false;
    const consumedMessages: ConversationMessageItem[] = [];
    for (const record of records) {
      const prepared = this.prepareConversationMessage(record.input);
      const modelInputContent = record.message.deliveryMode === "queue"
        ? `[Independent queued request ${record.message.id}]\nKeep earlier assignments and their results. Arrange this request with a new or reusable Subagent before claiming another batch. Preserve every source request ID when related requests share an assignment. Do not wait for worker completion to claim more work after a successful handoff.\n${prepared.modelInputContent}\n[End queued request]`
        : steerModelContent(prepared.modelInputContent);
      const userMessage = this.threadLog !== null && this.eventProjector !== null
        ? (() => {
            const pendingConsumption = this.database.preparePendingMessageConsumption(
              record.message.id,
              runId,
              modelInputContent,
            );
            this.appendWriteAheadThreadLog(conversationId, {
              payload: {
                attachmentIds: pendingConsumption.userMessage.attachments.map((attachment) => attachment.id),
                content: pendingConsumption.userMessage.content,
                message: pendingConsumption.userMessage,
                messageId: pendingConsumption.userMessage.id,
                modelContent: pendingConsumption.modelContent,
                pendingMessageId: pendingConsumption.pendingMessageId,
                runId,
                writeAhead: true,
              },
              type: "user_message",
            });
            return pendingConsumption.userMessage;
          })()
        : this.database.consumePendingMessageIntoRun(
            record.message.id,
            runId,
            modelInputContent,
          );
      if (this.threadLog === null || this.eventProjector === null) {
        this.appendShadowThreadLog(conversationId, {
          payload: {
            attachmentIds: userMessage.attachments.map((attachment) => attachment.id),
            content: userMessage.content,
            message: userMessage,
            messageId: userMessage.id,
            modelContent: modelInputContent,
            runId,
          },
          type: "user_message",
        });
      }
      this.database.collaboration.bindInput(record.message.id, runId, userMessage.id);
      consumedMessages.push(userMessage);
      const stableAttachments = this.attachments?.toModelAttachments(
        conversationId,
        record.message.attachmentIds,
        false,
        true,
      ) ?? [];
      messages.push({
        attachments: stableAttachments,
        content: modelInputContent,
        role: "user",
        toolCallId: null,
        toolCalls: []
      });
      const transientImageMessage = transientImageContextMessage(
        this.attachments?.toModelAttachments(
          conversationId,
          record.message.attachmentIds,
          true,
        ) ?? [],
      );
      if (transientImageMessage !== null) imageMessages.push(transientImageMessage);
    }
    this.appendPendingMessagesThreadLog(conversationId);
    // Publish the committed boundary with its queue update, before new model/tool events.
    this.emitPendingMessages(conversationId, emit, consumedMessages);
    return true;
  }

  private emitPendingMessages(
    conversationId: string,
    emit: RunEventEmitter,
    consumedMessages?: ConversationMessageItem[],
  ): void {
    this.emit(emit, {
      ...(consumedMessages === undefined ? {} : { consumedMessages }),
      conversationId,
      pendingMessages: this.database.listPendingMessages(conversationId),
      queuePaused: this.isPendingQueuePaused(conversationId),
      type: "pending_messages.updated"
    });
  }

  private appendPendingMessagesThreadLog(conversationId: string): void {
    const pendingMessages = this.database.listPendingMessageRecords(conversationId);
    this.appendShadowThreadLog(conversationId, {
      payload: {
        attachmentRefs: this.pendingMessageAttachmentReferences(conversationId, pendingMessages),
        pendingMessages,
      },
      type: "pending_messages_updated",
    });
  }

  private appendWriteAheadPendingMessages(
    conversationId: string,
    pendingMessages: readonly StoredPendingMessage[],
    questionAnswerId?: string,
  ): void {
    this.appendWriteAheadThreadLog(conversationId, {
      payload: {
        attachmentRefs: this.pendingMessageAttachmentReferences(conversationId, pendingMessages),
        pendingMessages,
        writeAhead: true,
        ...(questionAnswerId === undefined ? {} : { questionAnswerId }),
      },
      type: "pending_messages_updated",
    });
  }

  private pendingMessageAttachmentReferences(
    conversationId: string,
    pendingMessages: readonly StoredPendingMessage[],
  ): ConversationAttachment[] {
    const attachmentIds = [...new Set(
      pendingMessages.flatMap((pending) => pending.message.attachmentIds),
    )];
    return this.database.listThreadLogAttachmentReferences(conversationId, attachmentIds);
  }

  public cancelRun(runId: string, emit?: RunEventEmitter): void {
    const conversationId = this.runCoordinator.get(runId)?.conversationId ?? this.database.getRunConversationId(runId);
    if (conversationId !== null && conversationId !== undefined) {
      void this.cancelConversation(conversationId, emit);
      return;
    }
    this.cancelSingleRun(runId, emit);
  }

  /** Drain current work before the window or persistence owners are released. */
  public stopAllRuns(): Promise<void> {
    if (this.stopRunsPromise !== null) return this.stopRunsPromise;
    this.stoppingRuns = true;
    const titleJobs = [...this.titleJobs.values()];
    const summaryJobs = [...this.turnSummaryJobs.values()];
    for (const job of titleJobs) job.controller.abort();
    for (const job of summaryJobs) job.controller.abort();
    for (const wake of this.pendingAgentWakes.values()) clearTimeout(wake.timer);
    this.pendingAgentWakes.clear();
    const errors: unknown[] = [];
    try {
      for (const conversation of this.database.listAgentConversations()) {
        if (conversation.activeRunId === null) continue;
        try { this.setExecutionPaused(conversation.id, true); } catch (error) { errors.push(error); }
        try { this.cancelSingleRun(conversation.activeRunId); } catch (error) { errors.push(error); }
      }
    } catch (error) {
      errors.push(error);
    }
    this.stopRunsPromise = Promise.allSettled([
      this.runCoordinator.cancelAll(), ...titleJobs.map(job => job.finished), ...summaryJobs.map(job => job.finished),
    ])
      .then(results => { for (const result of results) if (result.status === "rejected") errors.push(result.reason); })
      .then(() => { if (errors.length > 0) throw new AggregateError(errors, "Run shutdown persistence failed."); })
      .finally(() => { this.stopRunsPromise = null; });
    return this.stopRunsPromise;
  }

  public resumeAfterWindowOpen(): void {
    if (this.stopRunsPromise !== null) throw new Error("Agent execution is still stopping.");
    this.stoppingRuns = false;
  }

  public cancelConversation(
    conversationId: string,
    emit: RunEventEmitter = () => undefined,
  ): Promise<void> {
    this.database.getConversation(conversationId);
    const interrupted = this.runCoordinator.getActiveForConversation(conversationId);
    const conversations = this.database.listAgentConversations();
    const ids = new Set([conversationId]);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const child of conversations) {
        if (child.threadKind === "subagent" && child.parentConversationId !== null
          && ids.has(child.parentConversationId) && !ids.has(child.id)) {
          ids.add(child.id);
          expanded = true;
        }
      }
    }
    // Fence all owned conversations before aborting: receipts may arrive during cancellation.
    for (const job of this.turnSummaryJobs.values()) {
      if (ids.has(job.conversationId)) job.controller.abort();
    }
    for (const id of ids) {
      this.titleJobs.get(id)?.controller.abort();
      this.setExecutionPaused(id, true);
      this.database.collaboration.cancelPending(id);
      this.userQuestions.cancelForConversation(id, emit);
    }
    for (const id of ids) {
      const runId = this.database.getConversation(id).activeRunId;
      if (runId !== null) this.cancelSingleRun(runId, emit);
      for (const task of this.database.listSubagentTasks(id)) {
        if (task.status !== "queued" && task.status !== "running") continue;
        const targetRunId = task.targetRunId;
        if (targetRunId !== null && this.runCoordinator.get(targetRunId) === undefined) {
          const targetConversationId = this.database.getRunConversationId(targetRunId);
          const targetRun = targetConversationId === null
            ? null
            : this.database.getConversationRunOutcome(targetConversationId, targetRunId);
          if (targetRun?.status === "queued" || targetRun?.status === "running") {
            this.cancelSingleRun(targetRunId, emit);
          } else {
            const completedTask = this.database.completeSubagentTaskByRun({
              error: "用户已停止此执行。",
              result: null,
              status: "cancelled",
              targetRunId,
            });
            if (completedTask !== null) {
              this.appendShadowThreadLog(completedTask.parentConversationId, {
                type: "subagent_task_completed",
                payload: { task: completedTask },
              });
            }
          }
        }
      }
    }
    for (const id of ids) {
      if (
        this.runCoordinator.getActiveForConversation(id) === undefined
        && this.database.getConversation(id).activeRunId === null
      ) {
        this.emit(emit, {
          conversation: this.database.getConversation(id),
          type: "conversation.updated",
        });
      }
    }
    return interrupted?.finished ?? Promise.resolve();
  }

  private setExecutionPaused(conversationId: string, paused: boolean): void {
    const wake = this.pendingAgentWakes.get(conversationId);
    if (wake !== undefined) clearTimeout(wake.timer);
    this.pendingAgentWakes.delete(conversationId);
    if (this.database.isConversationExecutionPaused(conversationId) === paused) return;
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(conversationId, {
        type: "conversation_execution_paused", payload: { paused },
      });
    } else {
      this.appendShadowThreadLog(conversationId, { type: "conversation_execution_paused", payload: { paused } });
      this.database.setConversationExecutionPaused(conversationId, paused);
    }
  }

  private cancelSingleRun(runId: string, emit: RunEventEmitter = () => undefined): void {
    this.turnSummaryJobs.get(runId)?.controller.abort();
    this.clearPendingChangeApprovals(runId);
    this.runCoordinator.cancel(runId);
    if (this.runCoordinator.get(runId) === undefined) {
      const conversationId = this.database.getRunConversationId(runId);
      if (conversationId === null) return;
      const run = this.database.getConversationRunOutcome(conversationId, runId);
      if (run?.status !== "queued" && run?.status !== "running") return;
      this.pauseInterruptedQueue(conversationId, emit);
      this.completeRunAndNotifySubagent({ conversationId, runId, assistant: null, result: null,
        status: "cancelled", error: "用户已停止此执行。", emit });
      for (const tool of this.database.expirePendingToolApprovalsForRun(runId)) {
        this.appendShadowThreadLog(conversationId, { type: "tool_approval_expired", payload: { runId, tool, toolId: tool.id } });
      }
      this.emit(emit, {
        agentError: null,
        conversationId,
        error: "用户已停止此执行。",
        runId,
        status: "cancelled",
        type: "run.finished",
      });
    }
  }

  public getContextUsage(rawInput: unknown, usageHistory?: UsageHistory): ConversationContextUsage {
    return computeConversationContextUsage({
      attachments: this.attachments,
      buildContext: (
        conversationId,
        workspace,
        permissionMode,
        contextWindowTokens,
        contextCompressionConfiguration,
      ) => this.buildContext(
        conversationId,
        workspace,
        permissionMode,
        contextWindowTokens,
        contextCompressionConfiguration,
        false,
        false,
        usageHistory,
      ),
      contextCompression: this.contextCompression,
      credentials: this.credentials,
      database: this.database,
      projectFileReferenceContent: (conversationId, referencedProjectPaths) =>
        this.projectFileReferenceContent(conversationId, referencedProjectPaths),
      referenceHistory: this.referenceHistory,
      resolveConversationWorkspace: (conversation) => this.resolveConversationWorkspace(conversation),
      threadLog: this.threadLog,
    }, rawInput);
  }

  public approveToolChange(rawInput: unknown): void {
    if (this.stoppingRuns) throw new ToolApprovalExpiredError();
    const input = approveToolChangeInputSchema.parse(rawInput);
    const pending = this.pendingChangeApprovals.get(input.toolId);
    const activeRun = this.runCoordinator.get(input.runId);
    if (pending === undefined || pending.runId !== input.runId || pending.decision !== null
      || activeRun === undefined || activeRun.controller.signal.aborted) {
      throw new ToolApprovalExpiredError();
    }
    if (input.approved && input.scope === "session" && pending.permissionTool === "external_read") {
      throw new Error("工作区外文件读取只能本次允许，不能保存为会话或 Agent 永久规则。");
    }
    const resumedTool = input.approved
      ? conversationToolItemSchema.parse({ ...pending.tool, status: "running" })
      : null;
    this.appendShadowThreadLog(pending.conversationId, {
      payload: {
        approved: input.approved,
        runId: input.runId,
        scope: input.scope,
        toolId: input.toolId,
        ...(resumedTool === null ? {} : { tool: resumedTool }),
      },
      type: "tool_approval_decided",
    });
    if (resumedTool !== null && (this.threadLog === null || this.eventProjector === null)) {
      this.database.updateTool(resumedTool);
    }
    if (input.approved) this.grantPermission(pending, input.scope);
    pending.resolve(input.approved);
    if (resumedTool !== null) {
      this.emit(pending.emit, {
        conversationId: pending.conversationId,
        runId: pending.runId,
        tool: resumedTool,
        type: "tool.started",
      });
    }
  }

  private clearPendingChangeApprovals(runId: string): void {
    for (const [toolId, pending] of this.pendingChangeApprovals) {
      if (pending.runId !== runId) continue;
      pending.resolve(false);
      this.pendingChangeApprovals.delete(toolId);
    }
  }

  public conversationPlan(input: import("@agent/protocol").ConversationPlanRequest) {
    if (!this.threadLog) throw new Error("当前会话不支持计划文档");
    const plans = new PlanStore(this.threadLog);
    return input.action === "read" ? plans.get(input.conversationId, input.planId, input.revision)
      : plans.save(input.conversationId, input.markdown, input, true);
  }

  private async executeRun(
    runId: string,
    conversationId: string,
    providerId: string | undefined,
    configuration: ModelConfiguration,
    contextCompressionConfiguration: ContextCompressionThreshold,
    permissionMode: ConversationPermissionMode,
    reasoning: ModelReasoningOption | undefined,
    requestContent: string,
    controller: AbortController,
    emit: RunEventEmitter,
    applicationOpen?: ApplicationOpenIntent,
  ): Promise<void> {
    let activeAssistantContent = "";
    let activeAssistantContentPersisted = false;
    let modelRetryFailurePersisted = false;
    const manualCompactionRun = isManualContextCompactionCommand(requestContent);
    let holdPendingAfterManualCompactionPause = false;
    try {
      this.activeSkillRefsByRun.set(runId, new Map());
      if (this.threadLog !== null && this.eventProjector !== null) {
        this.appendWriteAheadThreadLog(conversationId, {
          payload: { runId, writeAhead: true },
          type: "run_started",
        });
      } else {
        this.database.markRunRunning(runId);
        this.appendShadowThreadLog(conversationId, {
          payload: { runId },
          type: "run_started",
        });
      }
      this.emit(emit, {
        conversationId,
        modelId: configuration.modelId,
        runId,
        type: "run.started"
      });
      const conversation = this.database.getConversation(conversationId);
      const managedWorkItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(conversationId);
      if (managedWorkItem !== null) {
        this.database.collaboration.syncWorkItems([managedWorkItem]);
        this.database.collaboration.bindTask(runId, managedWorkItem.id, conversationId);
      }
      const operationOwner: ProjectOperationOwner = {
        conversationId,
        conversationTitle: conversation.title,
        runId,
      };
      const workspace = this.resolveConversationWorkspace(conversation);
      if (manualCompactionRun) {
        await this.prepareContext(
          conversationId,
          workspace,
          permissionMode,
          configuration.contextWindow ?? 0,
          contextCompressionConfiguration,
          configuration,
          controller.signal,
          runId,
          emit,
          true,
        );
        this.completeRunAndNotifySubagent({
          assistant: null,
          conversationId,
          emit,
          error: null,
          result: null,
          runId,
          status: "completed",
        });
        this.finishRunAndNotifyAgentSenders({
          conversationId,
          emit,
          error: null,
          result: null,
          runId,
          status: "completed",
        });
        this.emit(emit, {
          agentError: null,
          conversationId,
          error: null,
          runId,
          status: "completed",
          type: "run.finished",
        });
        return;
      }
      let hasSuccessfulToolExecution = false;
      // Only fresh, user-authored requests use local dispatch. Never replay from a recovered Run.
      const directOpen = this.toolRole(conversation) === "conversation" && this.computerUseTool !== null
        && applicationOpen ? { intent: applicationOpen, toolCallId: randomUUID() } : null;
      let localOpen = directOpen;
      let lastAssistantMessageId: string = randomUUID();
      let lastAssistantResult: ModelTurnResult | null = null;
      let followUpPending = false;
      let pendingRecoveryNotice: string | null = null;
      let truncationRecoveryCount = 0;
      let checklistChanged = false;
      let checklistRecoveryUsed = false;
      const reviewEnabled = directOpen === null && this.presentationTool !== null && modelSupportsVision(configuration)
        && capabilitiesForAgentRole(this.toolRole(conversation)).canInspectHtmlInline;
      let previewReview = reviewEnabled ? new PreviewReview(requestContent) : undefined;
      const reportProgress = this.toolRole(conversation) === "conversation";
      const plans = (reportProgress || this.toolRole(conversation) === "quick_coordinator") && this.threadLog ? new PlanStore(this.threadLog) : null;
      let planSession: PlanSession | null = null;
      let progress = new RuntimeProgress();
      let progressNotice: string | null = null;
      let preparedModelContext: BuiltContext | null = null;
      let currentImageMessages: ModelMessage[] = [];
      let lastRuntimeContextRefreshTurn = -1;
      const modelMessageIdsByTurn = new Map<number, string>();
      const agentMessageIdsPreparedInInitialContext = new Set<string>();
      const toolOutputSpill: ToolOutputSpillContext | undefined = this.toolOutputStore === null
        ? undefined
        : { conversationId, store: this.toolOutputStore };
      const callbacks: AgentLoopCallbacks = {
          beforeAgent: async () => {
            const previousSkills = this.skillRuntime === null ? [] : this.threadLog?.readSkillSnapshots(conversationId)
              ?? this.database.listTimeline(conversationId).flatMap(item => {
                if (item.kind !== "tool" || item.name !== "load_skill" || item.status !== "completed" || item.result === null) return [];
                const snapshot = skillSnapshotFromResult(item.result);
                return snapshot === null ? [] : [snapshot];
              });
            const activeSkills = this.skillRuntime?.restoreActiveSkills(
              previousSkills,
              this.skillRuntimeContext(conversation, workspace?.id),
              resolveActiveSkillContextBudget(configuration.contextWindow ?? 0),
            ) ?? [];
            const activeSkillMap = new Map(activeSkills.map(snapshot => [snapshot.id, snapshot]));
            if (this.progressiveToolDisclosure) {
              const disclosureRole = this.toolRole(conversation);
              const disclosureContext = { conversationId, projectId: workspace?.id, providerId };
              const allDefinitions = this.toolHandlers.getDefinitions(disclosureContext);
              const pluginDescriptors = this.toolPluginIndex.listDeferredToolkits(disclosureRole, disclosureContext);
              if (this.skillRuntime !== null && activeSkills.length > 0) {
                const catalog = this.skillRuntime.getCatalog(this.skillRuntimeContext(conversation, workspace?.id));
                const skillKeys = activeSkills.flatMap((snapshot) => {
                  const entry = catalog.find((item) => item.id === snapshot.id);
                  return entry === undefined ? [snapshot.id] : [snapshot.id, entry.name];
                });
                this.toolDisclosure.activateForSkill({
                  allDefinitions,
                  conversationId,
                  pluginDescriptors,
                  role: disclosureRole,
                  skillKeys,
                });
              }
              if (this.skillRuntime !== null) {
                const selection = this.toolDisclosure.selectAdvertisedTools({
                  allDefinitions,
                  conversationId,
                  pluginDescriptors,
                  role: disclosureRole,
                });
                const linkedKeys = selection.activeToolkits.flatMap((kit) => kit.linkedSkillIds ?? []);
                if (linkedKeys.length > 0) {
                  const skillCtx = this.skillRuntimeContext(conversation, workspace?.id);
                  const catalog = this.skillRuntime.getCatalog(skillCtx);
                  const candidateSnapshots = [...activeSkillMap.values()];
                  for (const key of linkedKeys) {
                    const entry = catalog.find(
                      (item) => item.id === key || item.name.toLowerCase() === key.toLowerCase(),
                    );
                    if (entry === undefined || activeSkillMap.has(entry.id)) continue;
                    try {
                      const loaded = this.skillRuntime.loadSkill(entry.id, skillCtx);
                      candidateSnapshots.push({ id: loaded.id, version: loaded.version, contentHash: loaded.contentHash });
                    } catch {
                      // Skip unavailable or invalid linked skill quietly during restore.
                    }
                  }
                  const bounded = this.skillRuntime.restoreActiveSkills(
                    candidateSnapshots,
                    skillCtx,
                    resolveActiveSkillContextBudget(configuration.contextWindow ?? 0),
                  );
                  activeSkills.splice(0, activeSkills.length, ...bounded);
                  activeSkillMap.clear();
                  for (const snapshot of bounded) activeSkillMap.set(snapshot.id, snapshot);
                }
              }
            }
            this.activeSkillRefsByRun.set(runId, activeSkillMap);
            const unreadAgentMessages = this.database.listUnreadAgentMessages(conversationId)
              .filter(message => message.deliveryMode !== "queue");
            const preparedContext = await this.prepareContext(
              conversationId,
              workspace,
              permissionMode,
              configuration.contextWindow ?? 0,
              contextCompressionConfiguration,
              configuration,
              controller.signal,
              runId,
              emit,
            );
            preparedModelContext = preparedContext;
            currentImageMessages = preparedContext.transientMessages.filter((message) => message.runtimeContext !== "memory");
            const preparedUserMessageContents = new Map<string, number>();
            for (const message of preparedContext.messages) {
              if (message.role !== "user") continue;
              preparedUserMessageContents.set(
                message.content,
                (preparedUserMessageContents.get(message.content) ?? 0) + 1,
              );
            }
            for (const message of unreadAgentMessages) {
              const content = agentMessageModelContent(message);
              const count = preparedUserMessageContents.get(content) ?? 0;
              if (count < 1) continue;
              agentMessageIdsPreparedInInitialContext.add(message.id);
              preparedUserMessageContents.set(content, count - 1);
            }
            planSession = PlanSession.start(plans, conversationId, requestContent,
              preparedContext.messages.findLast(message => message.role === "assistant")?.content);
            return { messages: preparedContext.messages, activeSkills };
          },
          beforeModel: async (state) => {
            const additions: ModelMessage[] = [];
            const incomingAgentMessages = this.database.listUnreadAgentMessages(conversationId)
              .filter(message => message.deliveryMode !== "queue");
            if (incomingAgentMessages.length > 0) {
              this.trackAgentMessagesForReply(runId, incomingAgentMessages);
              additions.push(...incomingAgentMessages
                .filter((message) => !agentMessageIdsPreparedInInitialContext.delete(message.id))
                .map((message) => ({
                attachments: [],
                content: agentMessageModelContent(message),
                role: "user" as const,
                toolCallId: null,
                toolCalls: [],
              })));
              this.consumeAgentResultBatch(conversationId, runId, incomingAgentMessages.map((message) => message.id));
            }
            const steerMessages: ModelMessage[] = [];
            const steerImageMessages: ModelMessage[] = [];
            const consumedSteer = this.consumePendingSteerMessages(
              conversationId, runId, steerMessages, steerImageMessages, emit,
            );
            if (consumedSteer) {
              localOpen = null;
              currentImageMessages = steerImageMessages;
              checklistChanged = false;
              previewReview = reviewEnabled ? new PreviewReview(steerMessages.at(-1)?.content) : undefined;
              progress = new RuntimeProgress();
              progressNotice = null;
            }
            const notice = pendingRecoveryNotice ?? progressNotice;
            progressNotice = null;
            const recovery: ModelMessage[] = notice === null || consumedSteer ? [] : [{
              attachments: [], content: notice, role: "user", toolCallId: null, toolCalls: [],
              ...(pendingRecoveryNotice === null ? { runtimeProgress: true as const } : {}),
            }];
            pendingRecoveryNotice = null;
            additions.push(...recovery);
            additions.push(...steerMessages);
            additions.push(...(planSession?.context() ?? []));
            const activeSkillContext = this.skillRuntime?.buildActiveContext(
              state.activeSkills,
              this.skillRuntimeContext(conversation, workspace?.id),
              resolveActiveSkillContextBudget(configuration.contextWindow ?? 0),
            );
            // A load in this tool batch is not permission to act before the model has read the body.
            this.modelVisibleSkillsByRun.set(runId, activeSkillContext == null ? [] : [...state.activeSkills]);
            const taskListContext = activeTaskListContextMessage(
              this.database.getTaskList(conversationId),
            );
            const directoryContext = this.collaborationContext(conversationId, runId);
            const pendingCount = conversation.coordinationMode === "parallel_queue" && !this.isPendingQueuePaused(conversationId)
              ? this.database.listPendingMessages(conversationId).filter(message => message.deliveryMode === "queue").length : 0;
            const runtimeContexts = {
              queue: pendingCount === 0 ? null : { attachments: [], role: "user" as const, toolCallId: null, toolCalls: [],
                content: `[Queue status] ${pendingCount} independent requests remain pending. Preview with list_pending_messages; arrange the current request first, then use claim_pending_messages to select the next request or related batch. Queue status is metadata, not a new user request.` },
              skills: activeSkillContext, checklist: taskListContext, directory: directoryContext,
            };
            const runtimeChanges = changedRuntimeContexts([...state.messages, ...additions], runtimeContexts);
            const currentContext = preparedModelContext;
            const contextMessages = [
              ...currentImageMessages,
              ...(currentContext?.transientMessages.filter((message) => message.runtimeContext === "memory") ?? []),
            ];
            if (currentContext !== null && state.turns > lastRuntimeContextRefreshTurn) {
              const modelMessageBudget = modelRequestMessageBudget(currentContext);
              const requestTokens = estimateModelMessagesTokens(normalizeModelFacingToolOutputs([
                ...state.messages,
                ...additions,
                ...runtimeChanges,
                ...contextMessages,
              ], toolOutputSpill));
              const reportedInputTokens = lastAssistantResult?.providerState?.usage?.inputTokens ?? 0;
              if (requestTokens > modelMessageBudget || reportedInputTokens > currentContext.usage.compressionThresholdTokens) {
                lastRuntimeContextRefreshTurn = state.turns;
                const refreshedContext = await this.prepareContext(
                  conversationId,
                  workspace,
                  permissionMode,
                  configuration.contextWindow ?? 0,
                  contextCompressionConfiguration,
                  configuration,
                  controller.signal,
                  runId,
                  emit,
                  false,
                  reportedInputTokens,
                );
                preparedModelContext = refreshedContext;
                return {
                  contextMessages: [...currentImageMessages, ...refreshedContext.transientMessages.filter((message) => message.runtimeContext === "memory")],
                  hasFollowUpInput: false,
                  messages: [],
                  replaceMessages: [...refreshedContext.messages, ...(planSession?.context(true) ?? []), ...recovery, ...changedRuntimeContexts(refreshedContext.messages, runtimeContexts)],
                };
              }
            }
            return {
              contextMessages,
              hasFollowUpInput: false,
              messages: [...additions, ...runtimeChanges],
            };
          },
          callModel: async (modelMessages, turn, hooks?: AgentLoopModelCallHooks) => {
            controller.signal.throwIfAborted();
            const isFinalModelTurn = turn >= FINAL_MODEL_TURN;
            const runBudgetMessage: ModelMessage | null = turn === FINAL_TOOL_CAPABLE_MODEL_TURN
              ? {
                  attachments: [],
                  content: [
                    "[Runtime budget notice] This is the last model turn that may call tools.",
                    "Run only essential final tools and close any active task list in this same tool batch.",
                    "The next model turn must provide the final answer without tools.",
                  ].join(" "),
                  role: "user",
                  toolCallId: null,
                  toolCalls: [],
                }
              : isFinalModelTurn
                ? {
                    attachments: [],
                    content: [
                      "[Runtime finalization] The tool budget is exhausted.",
                      "Do not request or describe more tool calls.",
                      "Answer now from the available evidence and state any unfinished or blocked work accurately.",
                    ].join(" "),
                    role: "user",
                    toolCallId: null,
                    toolCalls: [],
                  }
                : null;
            const messageId = modelMessageIdsByTurn.get(turn) ?? randomUUID();
            if (!modelMessageIdsByTurn.has(turn)) {
              modelMessageIdsByTurn.set(turn, messageId);
              lastAssistantMessageId = messageId;
              activeAssistantContent = "";
              activeAssistantContentPersisted = false;
            }
            const liveWindow = configuration.capabilities?.includes("vision") === false
              ? null : await this.computerUseTool?.liveWindowMessage?.(controller.signal);
            controller.signal.throwIfAborted();
            const request: ModelTurnRequest = {
              ...(hooks?.preferHttp ? { preferHttp: true } : {}),
              configuration,
              conversationId,
              emit,
              maxOutputTokens: resolveTurnMaxOutputTokens(configuration, reasoning),
              messageId,
              messages: [
                ...modelMessages,
                ...(liveWindow ? [liveWindow] : []),
                ...(runBudgetMessage === null ? [] : [runBudgetMessage]),
              ],
              onTextDelta: (delta) => {
                hooks?.onTextDelta?.();
                activeAssistantContent += delta;
              },
              permissionMode,
              reasoning,
              signal: controller.signal,
              runId,
              tools: isFinalModelTurn
                ? []
                : [...this.advertisedToolDefinitionsForConversation(conversationId, workspace?.id).advertised]
            };
            // The provider keys its cache on the advertised catalog. Plan
            // restrictions are enforced on resolved calls before preparation.
            const result = localOpen === null
              ? await this.completeModelTurn(request)
              : applicationOpenTurn(localOpen.intent, localOpen.toolCallId, turn, modelMessages);
            controller.signal.throwIfAborted();
            if (result.content.length > 0) activeAssistantContent = result.content;
            const toolCalls = result.toolCalls.map((toolCall) => ({
              ...toolCall,
              id: toolCall.id.trim(),
              name: toolCall.name.trim()
            }));
            if (toolCalls.some((toolCall) => toolCall.id.length === 0 || toolCall.name.length === 0)) {
              throw new ModelToolCallValidationError("模型返回了缺少 ID 或名称的工具调用，请重试。");
            }
            if (new Set(toolCalls.map((toolCall) => toolCall.id)).size !== toolCalls.length) {
              throw new ModelToolCallValidationError("模型本轮返回了重复的工具调用 ID，请重试。");
            }
            const previousToolCallIds = new Set(
              modelMessages.flatMap((message) =>
                message.role === "assistant"
                  ? message.toolCalls.map((toolCall) => toolCall.id)
                  : []
              ),
            );
            if (toolCalls.some((toolCall) => previousToolCallIds.has(toolCall.id))) {
              throw new ModelToolCallValidationError(
                "模型复用了当前上下文中已经存在的工具调用 ID，请使用新的 ID 后重试。",
              );
            }
            if (toolCalls.length > MAX_TOOL_CALLS_PER_MODEL_TURN) {
              throw new ToolCallLimitError(toolCalls.length, MAX_TOOL_CALLS_PER_MODEL_TURN);
            }
            const truncatedTurn = toolCalls.length === 0 && isOutputLengthTruncated(result.finishReason);
            // Once accepted, drop only re-readable uploads. Tool screenshots and retry inputs stay intact.
            if (toolCalls.length > 0 && currentImageMessages.length > 0
              && this.toolDefinitionsForConversation(conversationId).some(tool => tool.name === "view_attachments")
              && canRecallUploads(currentImageMessages, modelMessages)) {
              currentImageMessages = [];
            }
            if (!truncatedTurn) previewReview?.observeReply(messageId, result.content);
            if (truncatedTurn && !isFinalModelTurn && truncationRecoveryCount < 1) {
              truncationRecoveryCount += 1;
              pendingRecoveryNotice = [
                "[Runtime notice] Your previous response was truncated by the output token limit before finishing.",
                "Deliver a complete final result now (for long HTML/SVG or code in a project workspace, prefer writing a workspace file with write_file and calling present_html with its workspace-relative path, or output one complete closed code block),",
                "and update/close any active task list steps for this request.",
              ].join(" ");
            }
            if (!truncatedTurn && turn < FINAL_TOOL_CAPABLE_MODEL_TURN && toolCalls.length === 0 && result.content.trim().length > 0
              && (planSession || previewReview || (checklistChanged && !checklistRecoveryUsed))
              && this.database.listPendingMessageRecords(conversationId, "steer").length === 0) {
              pendingRecoveryNotice = planSession?.notice() ?? previewReview?.nextNotice() ?? null;
              if (pendingRecoveryNotice === null && checklistChanged && !checklistRecoveryUsed) {
                pendingRecoveryNotice = unfinishedChecklistNotice(this.database.getTaskList(conversationId));
                checklistRecoveryUsed = pendingRecoveryNotice !== null;
              }
            }
            followUpPending = toolCalls.length === 0 && (
              pendingRecoveryNotice !== null
              || this.database.listUnreadAgentMessages(conversationId).some(message => message.deliveryMode !== "queue")
              || this.database.listPendingMessageRecords(conversationId, "steer").length > 0
            );
            if (toolCalls.length === 0 && result.content.trim().length === 0) {
              // Empty responses are retried and, when necessary, rejected by
              // the model loop after the retry policy runs.
            } else {
              if (toolCalls.length > 0 || followUpPending) {
                if (this.threadLog !== null && this.eventProjector !== null) {
                  this.appendWriteAheadThreadLog(conversationId, {
                    payload: {
                      content: result.content,
                      messageId,
                      modelId: configuration.modelId,
                      ...(result.reasoningContent === undefined
                        ? {}
                        : { reasoningContent: result.reasoningContent }),
                      ...(result.providerState === undefined
                        ? {}
                        : { providerState: result.providerState }),
                      runId,
                      toolCalls,
                      writeAhead: true,
                    },
                    type: "assistant_message",
                  });
                } else {
                  const assistantMessage = this.database.appendAssistantTurn({
                    content: result.content,
                    conversationId,
                    messageId,
                    modelId: configuration.modelId,
                    ...(result.reasoningContent === undefined
                      ? {}
                      : { reasoningContent: result.reasoningContent }),
                    ...(result.providerState === undefined
                      ? {}
                      : { providerState: result.providerState }),
                    runId,
                    toolCalls
                  });
                  this.appendShadowThreadLog(conversationId, {
                    payload: {
                      content: result.content,
                      messageId,
                      modelId: configuration.modelId,
                      ...(result.reasoningContent === undefined
                        ? {}
                        : { reasoningContent: result.reasoningContent }),
                      ...(result.providerState === undefined
                        ? {}
                        : { providerState: result.providerState }),
                      runId,
                      timelineMessage: assistantMessage,
                      toolCalls,
                    },
                    type: "assistant_message",
                  });
                }
                activeAssistantContentPersisted = true;
              }
            }
            const normalizedResult = { ...result, toolCalls };
            lastAssistantResult = normalizedResult;
            if (toolCalls.length > 0 || result.content.trim().length > 0) {
              modelMessageIdsByTurn.delete(turn);
            }
            return normalizedResult;
          },
          executeTools: async (toolCalls, state) => {
            let changedStep = false;
            const groupTurn = this.database.collaboration.coordinatorRoom(conversationId) !== null || this.database.collaboration.runMessages(runId).length > 0;
            // Several providers can finish in the same poll phase. Admit one
            // batch at a time without holding the queue for the async tool work.
            const execution = await this.dispatchQueue.invoke(controller.signal, () => this.executeTools({
              planSession,
              previewReview: groupTurn ? undefined : previewReview,
              onTaskListChanged: list => {
                planSession?.observe(list);
                checklistChanged = !groupTurn && list?.status === "active";
                changedStep = checklistChanged && !!list?.tasks.some(step => step.status === "completed" || step.status === "blocked" || step.status === "failed");
              },
              configuration,
              contextCompressionConfiguration,
              conversationId,
              controller,
              emit,
              operationOwner,
              permissionMode,
              projectId: workspace?.id,
              providerId,
              reasoning,
              runId,
              toolCalls,
            }));
            // A natural-language proposal can also enter planning through an
            // explicit skill call. Prior turns' loaded skills do not switch modes.
            if (plans && !planSession && !groupTurn && toolCalls.some(call =>
              call.name === "load_skill" && execution.messages.some(message =>
                message.toolCallId === call.id && loadedPlanningSkill(message.content)))) {
              planSession = PlanSession.start(plans, conversationId, "/plan");
            }
            if (reportProgress && !groupTurn) {
              progressNotice = progress.afterBatch(toolCalls, state.lastResult?.content ?? "", changedStep, execution.successful);
            }
            hasSuccessfulToolExecution ||= execution.successful;
            // All results are durable. Give other runs and IPC a turn before
            // rebuilding the next request, including when many children exit together.
            await new Promise<void>(resolve => this.dispatchQueue.enqueue(resolve));
            const finishRun = groupTurn && execution.messages.some(message => {
              if (message.role !== "tool" || !toolCalls.some(call => call.id === message.toolCallId && ["post_team_message", "select_team_chat_members"].includes(call.name))) return false;
              try { return z.object({ ok: z.literal(true), turnComplete: z.literal(true) }).safeParse(JSON.parse(message.content)).success; }
              catch { return false; }
            });
            return { ...execution, finishRun };
          },
          hasFollowUpInput: () => followUpPending
            || pendingRecoveryNotice !== null
            || this.database.listUnreadAgentMessages(conversationId).some(message => message.deliveryMode !== "queue")
            || this.database.listPendingMessageRecords(conversationId, "steer").length > 0,
      };
      const contextWindowTokens = configuration.contextWindow ?? 0;
      const turnMaxOutputTokens = resolveTurnMaxOutputTokens(configuration, reasoning);
      const hardInputTokenBudget = contextWindowTokens > 0
        ? Math.max(
            Math.floor(contextWindowTokens * 0.75),
            Math.floor(contextWindowTokens * 0.92) - turnMaxOutputTokens,
          )
        : 0;
      const baseRetryPolicy = this.createModelRetryPolicy({
        configuration,
        hasSuccessfulToolExecution: () => hasSuccessfulToolExecution,
        providerId,
        runId,
        conversationId,
        emit,
        onFinalFailurePersisted: () => {
          modelRetryFailurePersisted = true;
        },
        signal: controller.signal,
      });
      const loopResult = await runAgentLoop({
        callbacks,
        initialMessages: [],
        maxSteps: MAX_AGENT_LOOPS,
        modelRetry: {
          ...baseRetryPolicy,
          onRetry: async retry => {
            await this.dispatchQueue.invoke(controller.signal, () => baseRetryPolicy.onRetry(retry));
          },
          onContextOverflow: ({ attempt, messages }) => {
            const shrunk = emergencyShrinkMessagesForOverflow(messages, attempt, toolOutputSpill);
            const unchanged = shrunk.length === messages.length
              && shrunk.every((item, index) =>
                item.content === messages[index]?.content
                && item.toolCalls.length === messages[index]?.toolCalls.length
              );
            return Promise.resolve(unchanged ? null : shrunk);
          },
        },
        prepareModelMessages: (messages) => {
          const normalized = normalizeModelFacingToolOutputs(messages, toolOutputSpill);
          if (hardInputTokenBudget <= 0) return normalized;
          const advertisedTools = this.advertisedToolDefinitionsForConversation(conversationId, workspace?.id).advertised;
          const toolDefTokens = estimateContextTokens(JSON.stringify(advertisedTools));
          return enforceHardInputBudget(normalized, {
            fixedOverheadTokens: toolDefTokens,
            hardInputTokenBudget,
            ...(toolOutputSpill === undefined ? {} : { spill: toolOutputSpill }),
          });
        },
        signal: controller.signal,
      });
      const rawResult = lastAssistantResult ?? loopResult.lastResult;
      if (rawResult === null) throw new Error("Agent loop finished without a model result.");
      if (this.database.collaboration.coordinationForRun(runId)?.coordinator?.status === "pending") {
        throw new ModelResponseError("协调 Agent 尚未选择回答成员，请继续协调。");
      }
      let result = rawResult;
      if (planSession && !isOutputLengthTruncated(result.finishReason)) {
        result = { ...result, content: (planSession as PlanSession).finish(result.content) };
      }
      if (result.toolCalls.length === 0 && isOutputLengthTruncated(result.finishReason)) {
        const truncated = appendOutputTruncationNotice(result.content);
        this.emit(emit, {
          conversationId,
          delta: truncated.suffix,
          messageId: lastAssistantMessageId,
          modelId: configuration.modelId,
          runId,
          ...(managedWorkItem === null ? {} : { teamWorkItemId: managedWorkItem.id }),
          type: "assistant.delta",
        });
        result = { ...result, content: truncated.content };
      }
      this.completeRunAndNotifySubagent({
        assistant: {
          content: result.content,
          kind: "turn",
          messageId: lastAssistantMessageId,
          modelId: configuration.modelId,
          ...(result.reasoningContent === undefined
            ? {}
            : { reasoningContent: result.reasoningContent }),
          ...(result.providerState === undefined
            ? {}
            : { providerState: result.providerState }),
        },
        conversationId,
        emit,
        error: null,
        result: result.content.trim() || null,
        runId,
        status: "completed",
      });
      const turnSummaryAgentInputs = [
        ...(this.agentInputsForSummaryByRun.get(runId) ?? []),
      ];
      this.finishRunAndNotifyAgentSenders({
        conversationId,
        emit,
        error: null,
        result: result.content.trim() || null,
        runId,
        status: "completed",
      });
      if (localOpen === null) this.updateModelConnectionStatus(providerId, configuration.modelId, "healthy");
      this.emit(emit, {
        agentError: null,
        conversationId,
        error: null,
        runId,
        status: "completed",
        type: "run.finished"
      });
      void this.generateAndPersistTurnSummary({
        agentInputs: turnSummaryAgentInputs,
        configuration,
        conversationId,
        runId,
        signal: controller.signal,
      });
    } catch (error) {
      const cancelled = controller.signal.aborted || isAbortError(error);
      holdPendingAfterManualCompactionPause = cancelled && manualCompactionRun;
      const status = cancelled ? "cancelled" : "failed";
      // Manual compaction is resumable: retain delivery priority across its pause.
      if (holdPendingAfterManualCompactionPause) this.setPendingQueuePaused(conversationId, true, emit);
      else this.pauseInterruptedQueue(conversationId, emit);
      const agentError = toMainAgentError(error, {
        operation: "agent.run",
        redactValues: [configuration.apiKey],
      });
      if (agentError.code === "MODEL_RUN_LIMIT_REACHED") {
        // Late receipts must not bypass the per-Run circuit breaker with a new Run.
        // Keep them unread; an explicit user continuation releases this fence.
        this.setExecutionPaused(conversationId, true);
      }
      const message = formatAgentError(agentError);
      if (!cancelled) {
        reportMainError(agentError, error, [configuration.apiKey]);
      }
      this.completeRunAndNotifySubagent({
        assistant: status === "failed" && !modelRetryFailurePersisted
          ? {
              content: message,
              kind: "failure",
              messageId: randomUUID(),
              modelId: configuration.modelId,
            }
          : activeAssistantContent.length > 0 && !activeAssistantContentPersisted
            ? {
                content: activeAssistantContent,
                kind: "cancelled",
                messageId: randomUUID(),
                modelId: configuration.modelId,
              }
            : null,
        conversationId,
        emit,
        error: message,
        result: null,
        runId,
        status,
      });
      this.finishRunAndNotifyAgentSenders({
        conversationId,
        emit,
        error: message,
        result: null,
        runId,
        status,
      });
      this.emit(emit, {
        agentError,
        conversationId,
        error: message,
        runId,
        status,
        type: "run.finished"
      });
    } finally {
      this.controlPreviews?.finish(runId);
      if (!this.toolPluginIndex.hasPlugin("builtin.computer-use")) {
        this.computerUseTool?.releaseRun(controller.signal);
      }
      this.clearPendingChangeApprovals(runId);
      if (!this.toolPluginIndex.hasPlugin("builtin.browser")) {
        this.browserToolPlugin?.closeBackground(conversationId);
      }
      for (const plugin of this.toolPlugins) {
        if (plugin.onRunFinished !== undefined) {
          try {
            await plugin.onRunFinished({
              conversationId,
              runId,
              signal: controller.signal,
            });
          } catch (error) {
            console.error(`Tool plugin ${plugin.id} run cleanup failed.`, error);
          }
        }
        if (plugin.disposeConversation === undefined) continue;
        try {
          await plugin.disposeConversation(conversationId);
        } catch (error) {
          console.error(`Tool plugin ${plugin.id} cleanup failed.`, error);
        }
      }
      for (const tool of this.database.expirePendingToolApprovalsForRun(runId)) {
        this.appendShadowThreadLog(tool.conversationId, {
          payload: {
            runId,
            tool,
            toolId: tool.id,
          },
          type: "tool_approval_expired",
        });
      }
      this.agentMessageDepthByRun.delete(runId);
      this.agentMessagesToReplyByRun.delete(runId);
      this.agentInputsForSummaryByRun.delete(runId);
      this.claimedPendingMessagesByRun.delete(runId);
      this.activeSkillRefsByRun.delete(runId);
      this.modelVisibleSkillsByRun.delete(runId);
      this.consecutiveValidationFailuresByRun.delete(runId);
      this.toolCallLedger.disposeRun(runId);
      if (this.legacyCheckpoints !== null) {
        try {
          await this.legacyCheckpoints.deleteThread(runId);
        } catch (error) {
          console.error("Legacy checkpoint cleanup failed.", error);
        }
      }
      const { wasReplacing } = this.runCoordinator.complete(runId);
      if (!wasReplacing && !holdPendingAfterManualCompactionPause) {
        this.startNextPendingRun(conversationId, emit);
        this.startUnreadAgentMessageRun(conversationId, 0, emit);
        this.dispatchTeamChat(emit);
      }
    }
  }

  private resolveSubagentAgent(
    parent: ConversationSummary,
    agentId: string | undefined,
  ): ConversationAgentBinding | null {
    if (agentId === undefined && parent.threadKind !== "team_lead") {
      return this.database.getConversationAgentBinding(parent.id);
    }
    const directory = this.agentDirectory?.getConfiguration();
    if (directory === undefined) {
      throw new Error("Agent configuration is unavailable for this Subagent request.");
    }
    const teamId = parent.teamId;
    const team = teamId === null
      ? undefined
      : directory.teams.find((candidate) => candidate.id === teamId);
    if (teamId !== null && (team === undefined || !team.enabled)) {
      throw new Error("The current conversation team is not available.");
    }
    const resolvedAgentId = agentId ?? team?.memberIds.find((memberId) =>
      memberId !== team.leadAgentId
      && directory.agents.some((candidate) => candidate.id === memberId && candidate.enabled)
    );
    if (resolvedAgentId === undefined) {
      throw new Error("The current Team Lead needs an enabled team member before creating a Worker.");
    }
    const agent = directory.agents.find((candidate) => candidate.id === resolvedAgentId);
    if (agent === undefined || !agent.enabled) {
      throw new Error("The selected Agent is not available.");
    }
    if (team !== undefined && !team.memberIds.includes(agent.id)) {
      throw new Error("The selected Agent is not a member of the current team.");
    }
    const member = team?.memberConfigurations[agent.id];
    const instructions = [agent.instructions, team?.instructions, member?.instructions]
      .filter((value): value is string => value !== undefined && value.trim().length > 0)
      .join("\n\n")
      .slice(0, 20_000);
    return {
      avatarIcon: agent.avatar.kind === "icon" ? agent.avatar.icon : null,
      id: agent.id,
      instructions,
      isDefault: agent.isDefault,
      name: agent.name,
      role: member?.role.trim() || agent.role,
    };
  }

  private agentDelegationContext(conversation: ConversationSummary): string[] {
    if (conversation.threadKind !== "team_lead" || conversation.teamId === null) return [];
    const directory = this.agentDirectory?.getConfiguration();
    const team = directory?.teams.find((candidate) =>
      candidate.id === conversation.teamId && candidate.enabled,
    );
    if (team === undefined) return [];
    return [
        "This is a persistent Agent Team. Do not create Subagents for Team work.",
        "Use get_team_context on demand to see the shared task timeline, participant responsibilities and compact results. One task can span several Runs. Read full member evidence only when needed; do not continually reload the whole Team history.",
        "The latest runtime Team execution context identifies the channel and current member roster. For channel=group: Publicly state ownership, important progress, blockers and shared decisions. Use post_team_message(intent=request) for a public assignment or send_agent_message for private work/details; never dispatch the same assignment through both. Dispatch independent work before waiting, then finish this turn; the runtime resumes you on completion receipts. If required results are pending, finish instead of polling wait_for_agent_message or histories. Read actual results on receipt, verify and deliver complex work in the group. For channel=private, delegate through send_agent_message with a conversationIds array from the current roster.",
        "For channel=group, distinguish questions, work and information-only notifications. An @ alone does not require acknowledgement; greetings and questions get a natural reply without task bookkeeping or unnecessary delegation. Finish only the current request; old tasks, promises and reference summaries do not authorize resuming work. For channel=private, every Team WorkItem must delegate to at least one durable member with expectReply=true before the Team Lead gives a final answer. For simple work choose only the best-matched member; add roles only when needed.",
        "channel=group 时，完成当前请求后结束本轮；历史里尚未完成的任务、此前的承诺和参考摘要都不是继续授权，不要在回复后顺手恢复旧工作。用户明确要求继续，或当前委派实际收到完成回执时，再处理对应任务。",
        "For implementation tasks, assign independent review and actual validation to a member who did not implement the change. If no independent member is available, explicitly take responsibility for the review. Distinguish executed checks from suggested checks and unresolved risks; a role label or final answer does not prove a check passed.",
        "Use resize_team_workers only when independent work is waiting and the appropriate role is busy. Assign file or module ownership before parallel changes, reread current content after a conflict and integrate deliberately; never force overwrite, reset or blindly merge another member's work.",
        "For channel=group, completion receipts identify public results without copying their text. Read them with read_team_messages, or read only the relevant private evidence with read_agent_conversation and a deliberate maxTokens budget. Do not disclose private transcripts or repeat a member's complete public answer. Publish only missing results, needed verification or delivery, useful integration, or an explicitly requested summary; otherwise finish silently. For channel=private, use replyInstruction to request a concise receipt separated from details by a standalone Markdown --- line. Check status with list_agent_conversations, read bounded evidence on demand, verify it and synthesize the result.",
      ];
  }

  private toolRole(conversation: ConversationSummary): AgentToolRole {
    if (this.database.collaboration.coordinatorRoom(conversation.id) !== null) return "team_coordinator";
    if (conversation.threadKind === "subagent") return "subagent";
    if (conversation.threadKind === "team_lead") return "team_lead";
    if (this.database.isTeamMemberConversation(conversation.id)) return "team_member";
    return conversation.coordinationMode === "parallel_queue" ? "quick_coordinator" : "conversation";
  }

  private teamWorkerContext(conversation: ConversationSummary): string[] {
    if (!capabilitiesForAgentRole(this.toolRole(conversation)).isTeamWorker) return [];
    return [
      "You are a persistent Team member. The latest runtime Team execution context identifies channel=group or channel=private. Work only on the current assigned request; do not create Subagents, repeat assignments already dispatched, or poll shared history. For group work, read the current group message and choose public reply, private communication with relevant teammates, or no outgoing message according to its request and your group role. An @ does not require an acknowledgement. User questions usually need a public answer; keep work details private through send_agent_message(conversationIds=[...]). Publish important milestones, blockers and shared decisions with post_team_message(intent=notify), using continueWork=true if you must keep working. Honor explicit reply-channel requirements and let the lead verify and deliver complex tasks. For private work, report progress or clarification with send_agent_message to the relevant Team participant. Start the final answer with the requested concise completion receipt, then a standalone Markdown --- line and supporting details; only the bounded receipt is returned automatically.",
      "channel=group 时，先判断本轮消息是否有问题、工作或纯信息同步；@ 不代表必须确认。问候、提问或明确要求确认时自然回应；没有新增事项的通知读完即结束，不发收到或重复现状。无需为闲聊读取旧未读消息或维护任务。完成当前请求后结束本轮；历史里尚未完成的任务、此前的承诺和参考摘要都不是继续授权，不要在回复后顺手恢复旧工作。用户明确要求继续，或当前委派实际收到完成回执时，再处理对应任务。",
      "The shared get_team_context timeline tells you what the Team and individual members have already done. Reuse verified facts, keep the current assignment as the scope, and use read_agent_conversation for evidence instead of loading every member's full history.",
    ];
  }

  private isTaskBoardEnabled(): boolean {
    if (this.pluginCatalog === null) return true;
    return this.pluginCatalog.list().some(
      (plugin) => plugin.id === TASK_BOARD_PLUGIN_ID && plugin.enabled,
    );
  }

  private isTeamWorkItemEnabledForConversation(conversationId: string | undefined): boolean {
    if (this.isTaskBoardEnabled()) return true;
    if (conversationId === undefined) return false;
    if (this.activeTeamCollaborationInstanceByConversation.has(conversationId)) return true;
    const conversation = this.database.getConversation(conversationId);
    return this.database
      .listTeamWorkItems(conversation.projectId === null ? {} : { projectId: conversation.projectId })
      .some((workItem) => workItem.sourceConversationId === conversationId);
  }

  private syncActiveTeamCollaboration(
    conversationId: string,
    teamCollaborationInstanceId: string | undefined,
  ): void {
    if (teamCollaborationInstanceId === undefined) {
      this.activeTeamCollaborationInstanceByConversation.delete(conversationId);
      return;
    }
    this.activeTeamCollaborationInstanceByConversation.set(conversationId, teamCollaborationInstanceId);
  }

  private teamCollaborationDirective(
    conversation: ConversationSummary,
    teamCollaborationInstanceId: string | undefined,
  ): string {
    if (teamCollaborationInstanceId === undefined) return "";
    if (
      conversation.parentConversationId !== null
      || conversation.threadKind !== "agent"
      || conversation.teamWorkItemId !== null
      || conversation.isArchived
    ) {
      throw new Error("只有普通主对话才能开启团队协作模式。");
    }
    const instance = this.database.getTeamInstance(teamCollaborationInstanceId);
    if (instance.isArchived) {
      throw new Error("所选协作团队已归档，请切换其他团队。");
    }
    if (instance.scope === "project" && instance.projectId !== conversation.projectId) {
      throw new Error("所选项目团队属于其他项目，无法在当前对话中协作。");
    }
    if (
      instance.scope === "conversation"
      && (instance.projectId !== conversation.projectId || instance.sourceConversationId !== conversation.id)
    ) {
      throw new Error("所选团队不属于当前对话。");
    }
    const teamName = instance.name;
    return [
      "[Team Collaboration Mode Active | runtime directive]",
      `The user explicitly enabled Team Collaboration Mode for this request, targeting Team @${teamName} (teamInstanceId: ${instance.id}; scope: ${instance.scope}).`,
      `Immediately call submit_team_work_item with teamInstanceId="${instance.id}", packaging the user's complete requirement (including any essential context from earlier turns or referenced files).`,
      "Do NOT execute the work directly yourself or answer in place of the Team. After submit_team_work_item succeeds, briefly tell the user that the task has been handed to the Team, they can watch the live collaboration graph below, and once the Team finishes you will review and report the results back here.",
    ].join("\n");
  }

  private teamDispatchContext(conversation: ConversationSummary): string[] {
    const catalogPrompt = this.teamWorkItemTool.getCatalogPrompt(conversation.id);
    return catalogPrompt === null ? [] : [catalogPrompt];
  }

  private coordinationContext(conversation: ConversationSummary): string[] {
    if (!capabilitiesForAgentRole(this.toolRole(conversation)).isQuickCoordinator) return [];
    return [
      "Quick coordination mode is enabled with full_access. You own a persistent queue of independent user requests and coordinate reusable Subagents. First arrange the current request through a successful child spawn or queued assignment; only then claim another request. New requests never replace or cancel earlier assignments. Preview the queue only to select candidates. After handing off the CURRENT accepted request, if real pending candidates exist, call claim_pending_messages immediately with their exact IDs for the selected next request or related batch. If the queue is empty, do not claim or invent placeholder IDs; finish current work or wait for already assigned children. A claimed request's full original input arrives at the next model boundary; only then register its task and delegate it. Never register, dispatch or use a task source from contentPreview, and never omit a source to work around an unclaimed preview.",
      "You, the main conversation, maintain the persistent task list (任务列表). Before delegation reuse known goal IDs and latest revisions directly. Read just a missing detail by ID, search by keyword only for uncertain matches. Register new goals with update_task_context, including small delegated tasks. Use taskContextId to select the corresponding bound goal when spawning from a multi-goal run. Different independent goals need different records; related follow-ups reuse the existing record. After claiming queued requests, use each original request ID as source.messageId with kind=conversation and this conversation as containerId. When updating an earlier task after another request has arrived, pass its original source explicitly, reading get_task_context if needed; never associate a different task's latest input by accident. Use update_task_context with updates:[{...}]; combine known changes for each task in one entry and batch several ready changes in one call. Keep the task ID and current revision, include the planned assignment in registration and reconcile actual results and evidence before final delivery. A handoff proceeding as planned needs no separate waiting-status update; update sooner only if the assignee, scope or failure changes. Do not make bookkeeping-only intermediate updates or repeat completion requests. Report completionRequested as awaiting confirmation unless completion was actually authorized. Closing a local execution checklist does not close or delete persistent task entries. Children report results without duplicating this list; their own multi-step work may use a local execution checklist (待办清单). Do not delegate work directly from queue previews before claiming its original input.",
      "Normally create one Subagent for each independent task when capacity permits. Reuse a suitable existing child for related follow-up work using send_agent_message with conversationIds: [childConversationId]. Assignments to your own children default to queue: a busy child finishes its current task before accepting its next queued task. Explicit deliveryMode=steer is reserved for user-requested amendments to that current task. A successful spawn or queued send is an accepted handoff; do not wait for worker completion before claiming more requests. Keep at most 8 children actively working; leave unarranged work pending. Reconcile every source request and child receipt before final delivery. Failed children require explicit retry/reassignment or a truthful failure report, never silent omission.",
      "Give each coding worker a distinct file/module ownership scope. Backend locks reject conflicting or stale writes; ask the owner to finish, reread current files and integrate deliberately. Do not force-reset or blindly merge another worker's edits. For substantive changes assign independent checking/testing before final delivery and distinguish actual test results from proposed checks.",
    ];
  }

  private spawnSubagent(input: {
    agentId: string | undefined;
    configuration: ModelConfiguration;
    contextCompressionConfiguration: ContextCompressionThreshold;
    emit: RunEventEmitter;
    icon: AgentAvatarIcon | undefined;
    name: string | undefined;
    parentConversationId: string;
    parentRunId: string;
    permissionMode: ConversationPermissionMode;
    projectId?: string | undefined;
    taskContextId?: string | undefined;
    providerId: string | undefined;
    reasoning: ModelReasoningOption | undefined;
    modelOverride: DelegationModelOverride | undefined;
    task: string;
  }): SubagentTask {
    if (this.stoppingRuns) throw new Error("Agent execution is stopping.");
    const parent = this.database.getConversation(input.parentConversationId);
    if (parent.isArchived) throw new Error("An archived conversation cannot start a Subagent.");
    const boundGoals = this.database.collaboration.runTasks(input.parentRunId);
    const assignedGoal = input.taskContextId === undefined
      ? boundGoals.length === 1 ? boundGoals[0] : undefined
      : this.database.collaboration.assertTaskAccess(input.taskContextId, parent.id);
    if (assignedGoal && (assignedGoal.mergedIntoId ||
      (assignedGoal.ownerConversationId !== parent.id && !boundGoals.some(goal => goal.id === assignedGoal.id)))) {
      throw new Error("Select a goal owned by this conversation or bound to this run.");
    }
    if (
      parent.threadKind === "subagent"
      && this.database.isTeamWorkItemExecutionTreeConversation(parent.id)
    ) {
      throw new Error("A Team WorkItem Subagent cannot delegate again; return its result to the Team Lead.");
    }

    const resolvedModel = resolveDelegationModelSelection({
      baseConfiguration: input.configuration,
      baseProviderId: input.providerId ?? parent.modelSelection?.providerId,
      baseReasoning: input.reasoning ?? parent.modelSelection?.reasoning ?? undefined,
      getConfiguration: (providerId, modelId) => this.credentials.getConfiguration(providerId, modelId),
      override: input.modelOverride,
    });
    const { configuration, providerId, reasoning } = resolvedModel;
    const switchedModel = input.modelOverride?.providerId !== undefined
      && input.modelOverride.modelId !== undefined;
    const contextCompressionConfiguration = !switchedModel
      ? input.contextCompressionConfiguration
      : resolveContextCompressionConfiguration(
          configuration,
          this.contextCompression.getConfiguration(),
        );

    const targetProject = input.projectId === undefined
      ? undefined
      : this.projects.listProjects().find((project) => project.id === input.projectId);
    if (input.projectId !== undefined && targetProject === undefined) {
      throw new Error(`指定的本地项目不存在：${input.projectId}`);
    }
    if (
      targetProject !== undefined
      && this.companionProjectAccessGuard !== null
      && !this.companionProjectAccessGuard(parent.id, targetProject.id)
    ) {
      throw new Error(`当前常驻助手未授权访问项目 ${targetProject.name}。`);
    }


    const selectedAgent = this.resolveSubagentAgent(parent, input.agentId);
    const title = input.name?.trim()
      || `${selectedAgent?.name ?? "Subagent"} · ${input.task.replace(/\s+/gu, " ").slice(0, 80)}`;
    const targetWorkspace = targetProject === undefined ? undefined
      : { projectId: targetProject.id, workspaceRootPath: targetProject.rootPath };
    const directLifecycle = isLocalHistoryConversation(parent) ? this.conversationLifecycle : null;
    const child = directLifecycle !== null
      ? directLifecycle.createOrdinarySubagent({
          parentConversationId: parent.id,
          agent: selectedAgent,
          avatarIcon: input.icon,
          modelSelection: resolvedModel.selection,
          permissionMode: input.permissionMode,
          ...(targetWorkspace === undefined ? {} : { targetWorkspace }),
          title,
        })
      : this.database.forkConversation(parent.id, "subagent", undefined, targetWorkspace);
    if (directLifecycle === null && resolvedModel.selection !== null) {
      (this.conversationLifecycle ?? this.database).setConversationModelSelection(
        child.id,
        resolvedModel.selection,
      );
    }
    if (targetProject === undefined) {
      this.projects.inheritConversationWorkspace(parent.id, child.id);
    }
    if (directLifecycle === null) {
      if (selectedAgent !== null) {
        (this.conversationLifecycle ?? this.database).bindConversationAgent(child.id, selectedAgent);
      }
      (this.conversationLifecycle ?? this.database).setConversationAvatarIcon(child.id, input.icon ?? null);
      (this.conversationLifecycle ?? this.database).setConversationPermissionMode(child.id, input.permissionMode);
      (this.conversationLifecycle ?? this.database).renameConversation(child.id, title);
      this.threadLogLegacyImporter?.importConversationIfMissing(child.id);
    }

    const executionSnapshot = createRunExecutionSnapshot({
      configuration,
      contextCompressionConfiguration,
      permissionMode: input.permissionMode,
      plugins: this.enabledPluginSnapshots(),
      providerId,
      reasoning,
      toolDefinitions: this.toolDefinitionsForConversation(child.id),
    });
    const useWriteAheadRun = this.threadLog !== null
      && this.eventProjector !== null
      && this.threadLog.hasConversation(child.id);
    const creation = useWriteAheadRun
      ? (() => {
          const queued = this.database.prepareRunWithUserMessage(
            child.id,
            input.task,
            configuration.modelId,
            [],
            input.task,
            executionSnapshot,
          );
          this.appendWriteAheadThreadLog(child.id, {
            payload: {
              attachmentIds: [],
              content: queued.userMessage.content,
              createdAt: queued.runCreatedAt,
              executionSnapshot,
              message: queued.userMessage,
              messageId: queued.userMessage.id,
              modelContent: queued.modelContent,
              modelId: queued.modelId,
              permissionMode: input.permissionMode,
              runId: queued.runId,
              title,
            },
            type: "run_queued",
          });
          return {
            conversation: this.database.getConversation(child.id),
            runId: queued.runId,
            userMessage: queued.userMessage,
          };
        })()
      : this.database.createRunWithUserMessage(
          child.id,
          input.task,
          configuration.modelId,
          [],
          input.task,
          executionSnapshot,
        );
    if (!useWriteAheadRun) {
      this.appendShadowThreadLog(child.id, {
        payload: {
          attachmentIds: [],
          content: input.task,
          messageId: creation.userMessage.id,
          message: creation.userMessage,
          modelContent: input.task,
          runId: creation.runId,
        },
        type: "user_message",
      });
      this.appendShadowThreadLog(child.id, {
        payload: {
          createdAt: creation.userMessage.createdAt,
          executionSnapshot,
          modelId: configuration.modelId,
          permissionMode: input.permissionMode,
          runId: creation.runId,
        },
        type: "run_created",
      });
    }
    const task = this.database.createSubagentTask({
      childConversationId: child.id,
      parentConversationId: parent.id,
      sourceRunId: input.parentRunId,
      task: input.task,
      title,
    });
    if (assignedGoal) {
      if (!boundGoals.some(goal => goal.id === assignedGoal.id)) {
        this.database.collaboration.bindTask(input.parentRunId, assignedGoal.id, parent.id);
      }
      this.database.collaboration.bindTask(creation.runId, assignedGoal.id, child.id);
      this.database.collaboration.linkTask({ id: assignedGoal.id, source: { kind: "conversation", containerId: child.id,
        messageId: creation.userMessage.id, runId: creation.runId, purpose: "request" } });
    }
    const startedTask = this.database.assignSubagentTaskRun(task.id, creation.runId);
    this.appendShadowThreadLog(parent.id, {
      payload: { task: startedTask },
      type: "subagent_task_created",
    });
    const parentDepth = this.agentMessageDepthByRun.get(input.parentRunId) ?? 0;
    this.agentMessageDepthByRun.set(creation.runId, parentDepth + 1);
    this.emit(input.emit, {
      conversation: this.database.getConversation(parent.id),
      type: "conversation.updated",
    });
    this.emit(input.emit, {
      conversation: {
        ...this.database.getConversation(child.id),
        activeRunId: creation.runId,
        lastRunStatus: "queued",
      },
      type: "conversation.updated",
    });
    this.runCoordinator.schedule(creation.runId, child.id, async (controller) => {
      await this.executeRun(
        creation.runId,
        child.id,
        providerId,
        configuration,
        structuredClone(contextCompressionConfiguration),
        input.permissionMode,
        reasoning,
        input.task,
        controller,
        input.emit,
      );
    });
    return startedTask;
  }

  private completeRunAndNotifySubagent(input: {
    assistant: CompleteRunInput["assistant"];
    conversationId: string;
    emit: RunEventEmitter;
    error: string | null;
    result: string | null;
    runId: string;
    status: "completed" | "failed" | "cancelled";
  }): void {
    const teamWorkItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(
      input.conversationId,
    );
    if (teamWorkItem !== null) {
      const directOutput = input.result ?? input.assistant?.content ?? "";
      const outputContent = directOutput.trim().length > 0
        ? directOutput
        : (input.status === "completed"
          ? (this.database.getLatestCompletedAssistantContent(input.conversationId) ?? "")
          : "");
      this.database.recordTeamCollaborationOutput({
        content: outputContent,
        conversationId: input.conversationId,
        runId: input.runId,
        workItemId: teamWorkItem.id,
      });
    }
    const canWriteAheadTerminal = this.threadLog !== null && this.eventProjector !== null;
    if (canWriteAheadTerminal) {
      // Clear the authoritative activeRunId before projecting the terminal
      // event. Projection may be delayed or fail on stale history, but the
      // renderer must still be able to stop showing the run as active.
      this.database.finishRun(input.runId, input.status, input.error);
      const assistant = input.assistant;
      this.appendWriteAheadThreadLog(input.conversationId, {
        payload: {
          assistantKind: assistant?.kind ?? null,
          content: assistant?.content ?? null,
          error: input.error,
          messageId: assistant?.messageId ?? null,
          modelId: assistant?.modelId ?? null,
          ...(assistant !== null
            && assistant.kind !== "failure"
            && assistant.reasoningContent !== undefined
            ? { reasoningContent: assistant.reasoningContent }
            : {}),
          ...(assistant !== null
            && assistant.kind !== "failure"
            && assistant.providerState !== undefined
            ? { providerState: assistant.providerState }
            : {}),
          result: input.result,
          runId: input.runId,
          status: input.status,
        },
        type: "run_terminal",
      });
      this.emit(input.emit, {
        conversation: this.database.getConversation(input.conversationId),
        type: "conversation.updated",
      });
      const task = this.database.completeSubagentTaskByRun({
        error: input.error, result: input.result, status: input.status, targetRunId: input.runId,
      });
      if (task !== null) {
        this.appendShadowThreadLog(task.parentConversationId, { type: "subagent_task_completed", payload: { task } });
        const message = this.database.deliverSubagentTaskResult(task.id);
        if (message !== null) this.appendAgentMessageThreadLog(message);
        this.emit(input.emit, { type: "conversation.updated", conversation: this.database.getConversation(task.parentConversationId) });
        this.subagentTool.notifyTaskCompleted(this.database.getSubagentTask(task.id));
        if (message !== null) {
          this.agentCommunicationTool.notifyMessage(message);
          this.handleAgentMessageSent(message, input.emit);
        }
      }
      return;
    }
    const completedRun = this.database.completeRun({
      assistant: input.assistant,
      conversationId: input.conversationId,
      error: input.error,
      result: input.result,
      runId: input.runId,
      status: input.status,
    });
    if (input.assistant !== null) {
      this.appendShadowThreadLog(input.conversationId, {
        payload: {
          content: input.assistant.content,
          messageId: input.assistant.messageId,
          modelId: input.assistant.modelId,
          ...(input.assistant.kind !== "failure" && input.assistant.reasoningContent !== undefined
            ? { reasoningContent: input.assistant.reasoningContent }
            : {}),
          ...(input.assistant.kind === "turn" && input.assistant.providerState !== undefined
            ? { providerState: input.assistant.providerState }
            : {}),
          runId: input.runId,
          status: input.status,
          timelineMessage: completedRun.assistantMessage,
          toolCalls: [],
        },
        type: "assistant_message",
      });
    }
    this.appendShadowThreadLog(input.conversationId, {
      payload: {
        error: input.error,
        result: input.result,
        runId: input.runId,
        status: input.status,
      },
      type: "run_finished",
    });
    this.emit(input.emit, {
      conversation: this.database.getConversation(input.conversationId),
      type: "conversation.updated",
    });
    if (completedRun.subagentTask === null) return;
    this.appendShadowThreadLog(completedRun.subagentTask.parentConversationId, {
      payload: {
        task: {
          ...completedRun.subagentTask,
          resultMessageId: completedRun.subagentResultMessage?.id
            ?? completedRun.subagentTask.resultMessageId,
        },
      },
      type: "subagent_task_completed",
    });
    try {
      this.emit(input.emit, {
        conversation: this.database.getConversation(
          completedRun.subagentTask.parentConversationId,
        ),
        type: "conversation.updated",
      });
      this.subagentTool.notifyTaskCompleted(completedRun.subagentTask);
      if (completedRun.subagentResultMessage === null) return;
      this.agentCommunicationTool.notifyMessage(completedRun.subagentResultMessage);
      this.handleAgentMessageSent(completedRun.subagentResultMessage, input.emit);
    } catch (error) {
      const agentError = toMainAgentError(error, {
        operation: "subagent.result.deliver",
      });
      reportMainError(agentError, error);
    }
  }

  private finishRunAndNotifyAgentSenders(input: {
    conversationId: string;
    emit: RunEventEmitter;
    error: string | null;
    result: string | null;
    runId: string;
    status: "completed" | "failed" | "cancelled";
  }): void {
    const triggers = this.agentMessagesToReplyByRun.get(input.runId) ?? [];
    this.agentMessagesToReplyByRun.delete(input.runId);
    const bySender = new Map<string, ConversationAgentMessageItem>();
    for (const trigger of triggers) {
      if (!bySender.has(trigger.senderConversationId)) {
        bySender.set(trigger.senderConversationId, trigger);
      }
    }
    for (const trigger of bySender.values()) {
      try {
        const content = agentResultReceiptContent(input);
        const message = this.database.sendAgentMessage({
          content,
          fileChanges: this.database.listRunFileChanges(input.conversationId, input.runId),
          executionStatus: input.status,
          summaryStatus: input.result?.trim() ? "provided" : "missing",
          executionError: input.error,
          messageType: "agent_result",
          runId: input.runId,
          senderConversationId: input.conversationId,
          targetConversationId: trigger.senderConversationId,
          taskId: trigger.id,
        });
        this.agentCommunicationTool.notifyMessage(message);
        this.handleAgentMessageSent(message, input.emit);
      } catch (error) {
        const agentError = toMainAgentError(error, {
          operation: "agent.message.result.deliver",
        });
        reportMainError(agentError, error);
      }
    }
  }

  private trackAgentMessagesForReply(
    runId: string,
    messages: readonly ConversationAgentMessageItem[],
  ): void {
    for (const message of messages) {
      if (message.messageType === "agent_result" && message.taskId !== null) {
        const source = this.database.collaboration.deliverySource(message.taskId);
        if (source !== null) {
          if (message.executionStatus === "cancelled") continue;
          this.database.collaboration.relateRun(runId, source.id);
        }
      }
      if (message.runId === null) continue;
      if (message.executionStatus !== "cancelled") {
        const team = this.database.getTeamInstanceForConversation(message.conversationId);
        for (const source of this.database.collaboration.runMessages(message.runId)) {
          if (source.teamInstanceId === team?.id) this.database.collaboration.relateRun(runId, source.id);
        }
      }
      const related = this.database.collaboration.runTasks(message.runId);
      // A direct instruction from a multi-goal parent does not assign all its goals.
      if (message.messageType === "message" && related.length > 1) continue;
      for (const task of related) {
        this.database.collaboration.bindTask(runId, task.id, message.conversationId);
        // Subagent receipts are hidden envelopes; run.finished links the original child result.
        if (message.messageType !== "task_result") this.database.collaboration.linkTask({ id: task.id, source: { kind: "conversation", containerId: message.conversationId,
          messageId: message.id, runId, purpose: message.messageType === "message" ? "request" : "result" } });
      }
    }
    const summaryInputs = this.agentInputsForSummaryByRun.get(runId) ?? [];
    const summaryInputIds = new Set(summaryInputs.map((message) => message.id));
    summaryInputs.push(...messages.filter((message) => !summaryInputIds.has(message.id)));
    this.agentInputsForSummaryByRun.set(runId, summaryInputs);
    const eligible = messages.filter((message) => message.messageType === "message");
    if (eligible.length === 0) return;
    const tracked = this.agentMessagesToReplyByRun.get(runId) ?? [];
    const trackedIds = new Set(tracked.map((message) => message.id));
    tracked.push(...eligible.filter((message) => !trackedIds.has(message.id)));
    this.agentMessagesToReplyByRun.set(runId, tracked);
  }

  private handleAgentMessageSent(
    message: ConversationAgentMessageItem,
    emit: RunEventEmitter,
    targetDepthOverride?: number,
  ): void {
    this.appendAgentMessageThreadLog(message);
    if (message.messageType === "message"
      && !this.database.isConversationExecutionPaused(message.senderConversationId)
      && this.database.getConversation(message.conversationId).parentConversationId === message.senderConversationId) {
      this.setExecutionPaused(message.conversationId, false);
    }
    if (message.messageType !== "task_result") {
      this.emit(emit, {
        conversationId: message.conversationId,
        message,
        type: "agent_message.received",
      });
    }
    const teamWorkItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(
      message.senderConversationId,
    );
    if (teamWorkItem !== null && !(message.messageType === "agent_result" && message.taskId !== null && this.database.collaboration.deliverySource(message.taskId) !== null)) {
      this.database.recordTeamCollaborationMessage({ message, workItemId: teamWorkItem.id });
      this.database.recordTeamMemberAssignment({ message, workItemId: teamWorkItem.id });
    }
    const sourceDepth = message.runId === null
      ? 0
      : this.agentMessageDepthByRun.get(message.runId) ?? 0;
    const nextDepth = targetDepthOverride ?? (message.deliveryMode === "queue" ? 0 : sourceDepth + 1);
    this.startUnreadAgentMessageRun(message.conversationId, nextDepth, emit);
  }

  private appendAgentMessageThreadLog(message: ConversationAgentMessageItem): void {
    this.appendShadowThreadLog(message.conversationId, {
      payload: {
        content: message.content,
        message,
        messageId: message.id,
        messageType: message.messageType,
        modelContent: agentMessageModelContent(message),
        runId: message.runId,
        senderConversationId: message.senderConversationId,
        taskId: message.taskId,
      },
      type: "agent_message",
    }, "messageId");
  }

  private appendAgentMessageReadThreadLog(
    conversationId: string,
    messageIds: readonly string[],
  ): void {
    for (const messageId of new Set(messageIds)) {
      this.appendShadowThreadLog(conversationId, {
        payload: { messageId },
        type: "agent_message_read",
      }, "messageId");
    }
  }

  private consumeAgentResultBatch(conversationId: string, runId: string, messageIds: string[]): void {
    const queuedMessages = this.database.listUnreadAgentMessages(conversationId)
      .filter(message => message.deliveryMode === "queue" && messageIds.includes(message.id))
      .map(message => ({ messageId: message.id, modelContent: agentMessageModelContent(message) }));
    const payload = { runId, messageIds, ...(queuedMessages.length === 0 ? {} : { queuedMessages }) };
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(conversationId, {
        type: "agent_messages_consumed", payload,
      });
    } else {
      this.appendShadowThreadLog(conversationId, { type: "agent_messages_consumed", payload });
      this.database.markAgentMessagesRead(messageIds, runId);
    }
  }

  private startUnreadAgentMessageRun(
    conversationId: string,
    targetDepth: number,
    emit: RunEventEmitter,
    flush = false,
  ): void {
    if (this.stoppingRuns) return;
    if (!this.database.isOpen() || !this.database.hasConversation(conversationId) || this.database.isConversationExecutionPaused(conversationId)) return;
    this.eventProjector?.ensureConversationHistoryProjected(conversationId);
    const unreadMessages = this.database.listUnreadAgentMessages(conversationId);
    if (unreadMessages.length === 0) return;
    for (const message of unreadMessages) {
      this.appendAgentMessageThreadLog(message);
    }
    // Recovery notices remain available to the user and the next explicit turn,
    // but must not start another autonomous run after the application stopped.
    if (!unreadMessages.some((message) => message.autoWake !== false)) return;
    const targetConversation = this.database.getConversation(conversationId);
    if (targetConversation.isArchived) return;
    if (targetConversation.activeRunId !== null) {
      this.trackAgentMessagesForReply(targetConversation.activeRunId, unreadMessages.filter(message => message.deliveryMode !== "queue"));
      const currentDepth = this.agentMessageDepthByRun.get(targetConversation.activeRunId) ?? 0;
      this.agentMessageDepthByRun.set(
        targetConversation.activeRunId,
        Math.max(currentDepth, targetDepth),
      );
      return;
    }
    // One fixed coalescing window, not a debounce that can starve under load.
    if (!flush && unreadMessages.every((message) => message.messageType !== "message")) {
      const pending = this.pendingAgentWakes.get(conversationId);
      if (pending !== undefined) {
        pending.depth = Math.max(pending.depth, targetDepth);
        return;
      }
      const wake = { depth: targetDepth, timer: setTimeout(() => {
        this.pendingAgentWakes.delete(conversationId);
        this.startUnreadAgentMessageRun(conversationId, wake.depth, emit, true);
      }, 200) };
      this.pendingAgentWakes.set(conversationId, wake);
      return;
    }
    const pendingWake = this.pendingAgentWakes.get(conversationId);
    if (pendingWake !== undefined) clearTimeout(pendingWake.timer);
    this.pendingAgentWakes.delete(conversationId);
    if (this.runCoordinator.getActiveForConversation(conversationId) !== undefined) return;
    const managedWorkItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(
      conversationId,
    );
    const isManagedWorkItemConversation = managedWorkItem !== null;
    const isTeamLeadCoordinator = managedWorkItem?.executionConversationId === conversationId;
    const maxDepth = this.database.collaboration.autoMessageDepthLimit(conversationId,
      unreadMessages.flatMap(message => message.runId === null ? [] : [message.runId]));
    if (targetDepth > maxDepth) {
      if (managedWorkItem !== null) {
        try {
          this.database.blockTeamWorkItem(
            managedWorkItem.id,
            "团队自动汇总超过安全协作深度，任务需要人工确认。",
          );
        } catch (error) {
          reportMainError(
            toMainAgentError(error, { operation: "team.work_item.auto_run.depth_limit" }),
            error,
          );
        }
      }
      return;
    }
    if (isManagedWorkItemConversation && managedWorkItem === null) return;

    let managedContinuationRunId: string | null = null;
    try {
      const previousSnapshot = this.database.getLatestRunExecutionSnapshot(conversationId);
      const selection = targetConversation.modelSelection
        ?? managedWorkItem?.modelSelection
        ?? (previousSnapshot?.providerId === null || previousSnapshot?.providerId === undefined
          ? null
          : {
              modelId: previousSnapshot.modelId,
              providerId: previousSnapshot.providerId,
              reasoning: previousSnapshot.reasoning,
            });
      const providerId = selection?.providerId;
      const configuration = this.credentials.getConfiguration(providerId, selection?.modelId);
      const reasoning = selection?.reasoning === null
        ? undefined
        : resolveConfiguredReasoning(selection?.reasoning, configuration);
      const previousSubagentSnapshot = targetConversation.threadKind === "subagent"
        ? previousSnapshot
        : null;
      const permissionMode = managedWorkItem?.permissionMode
        ?? (targetConversation.permissionMode === "request_approval" || targetConversation.permissionMode === "auto_review"
          ? targetConversation.permissionMode : undefined)
        ?? previousSubagentSnapshot?.permissionMode
        ?? targetConversation.permissionMode
        ?? DEFAULT_PERMISSION_MODE;
      if (managedWorkItem !== null) {
        (this.conversationLifecycle ?? this.database).setConversationPermissionMode(conversationId, permissionMode);
      }
      const contextCompressionConfiguration = structuredClone(
        resolveContextCompressionConfiguration(
          configuration,
          this.contextCompression.getConfiguration(),
        ),
      );
      const executionSnapshot = createRunExecutionSnapshot({
        configuration,
        contextCompressionConfiguration,
        permissionMode,
        plugins: this.enabledPluginSnapshots(),
        providerId,
        reasoning,
        toolDefinitions: this.toolDefinitionsForConversation(conversationId),
      });
      const creation = managedWorkItem === null || !isTeamLeadCoordinator
        ? this.database.createRunForAgentMessage(
            conversationId,
            configuration.modelId,
            executionSnapshot,
          )
        : this.database.createTeamWorkItemContinuationRun({
            conversationId,
            executionSnapshot,
            modelId: configuration.modelId,
            workItemId: managedWorkItem.id,
          });
      if (managedWorkItem !== null) managedContinuationRunId = creation.runId;
      this.appendShadowThreadLog(conversationId, {
        payload: {
          createdAt: new Date().toISOString(),
          executionSnapshot,
          modelId: configuration.modelId,
          permissionMode,
          runId: creation.runId,
        },
        type: "run_created",
      });
      this.agentMessageDepthByRun.set(creation.runId, targetDepth);
      const queuedAssignment = unreadMessages.find(message => message.deliveryMode === "queue");
      if (queuedAssignment !== undefined) this.consumeAgentResultBatch(conversationId, creation.runId, [queuedAssignment.id]);
      this.trackAgentMessagesForReply(creation.runId, unreadMessages.filter(message => message.deliveryMode !== "queue" || message.id === queuedAssignment?.id));
      if (!this.database.isConversationFork(conversationId)) {
        this.emit(emit, {
          conversation: creation.conversation,
          type: "conversation.updated",
        });
      }
      this.runCoordinator.schedule(creation.runId, conversationId, async (controller) => {
        await this.executeRun(
          creation.runId,
          conversationId,
          providerId,
          configuration,
          contextCompressionConfiguration,
          permissionMode,
          reasoning,
          "",
          controller,
          emit,
        );
      });
    } catch (error) {
      const agentError = toMainAgentError(error, {
        operation: "agent.message.auto_run",
      });
      if (managedWorkItem !== null) {
        try {
          if (managedContinuationRunId !== null) {
            this.database.finishRun(
              managedContinuationRunId,
              "cancelled",
              "Team WorkItem consolidation Run could not be scheduled.",
            );
          }
          this.database.blockTeamWorkItem(managedWorkItem.id, agentError.message);
        } catch (blockError) {
          reportMainError(
            toMainAgentError(blockError, { operation: "team.work_item.auto_run.block" }),
            blockError,
          );
        }
      }
      reportMainError(agentError, error);
    }
  }

  private updateModelConnectionStatus(
    providerId: string | undefined,
    modelId: string,
    status: "healthy" | "error"
  ): void {
    if (providerId === undefined) return;
    this.credentials.setModelConnectionStatus?.(providerId, modelId, status);
  }

  private createModelRetryPolicy(input: {
    configuration: ModelConfiguration;
    conversationId: string;
    emit: RunEventEmitter;
    hasSuccessfulToolExecution: () => boolean;
    onFinalFailurePersisted: () => void;
    providerId: string | undefined;
    runId: string;
    signal: AbortSignal;
  }): AgentLoopModelRetry {
    return createRuntimeModelRetryPolicy({
      apiKey: input.configuration.apiKey,
      conversationId: input.conversationId,
      emit: event => this.emit(input.emit, event),
      hasSuccessfulToolExecution: input.hasSuccessfulToolExecution,
      markConnectionError: () => this.updateModelConnectionStatus(input.providerId, input.configuration.modelId, "error"),
      maxRetries: MAX_MODEL_RECONNECT_ATTEMPTS,
      onFinalFailurePersisted: input.onFinalFailurePersisted,
      persistRetry: retry => this.persistModelRetry(retry),
      runId: input.runId,
      signal: input.signal,
      wait: this.waitForRetry,
    });
  }

  private persistModelRetry(retry: ConversationModelRetryItem): void {
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(retry.conversationId, {
        payload: { retry, writeAhead: true },
        type: "model_retry_updated",
      });
      return;
    }
    this.database.upsertModelRetry(retry);
    this.appendShadowThreadLog(retry.conversationId, {
      payload: { retry },
      type: "model_retry_updated",
    });
  }

  private async completeModelTurn(input: ModelTurnRequest): Promise<ModelTurnResult> {
    input.signal.throwIfAborted();
    const teamWorkItemId = this.database.getRunningTeamWorkItemByExecutionTreeConversation(
      input.conversationId,
    )?.id;
    this.emit(input.emit, {
      conversationId: input.conversationId,
      estimatedInputTokens: input.messages.reduce((total, message) => {
        const estimate = estimateModelMessageTokens(message);
        return total + estimate.contentTokens + estimate.attachmentTokens + estimate.toolCallTokens;
      }, estimateContextTokens(JSON.stringify(input.tools))),
      runId: input.runId,
      type: "model.request_started"
    });
    const result = await this.modelGateway.completeTurn({
      ...(input.preferHttp ? { preferHttp: true } : {}),
      cacheKey: `aster:${input.conversationId}`,
      onFirstToken: (latencyMs) => {
        this.emit(input.emit, {
          conversationId: input.conversationId,
          runId: input.runId,
          latencyMs,
          type: "model.first_token_received",
        });
      },
      configuration: input.configuration,
      maxOutputTokens: input.maxOutputTokens,
      messages: input.messages,
      onReasoningDelta: (event) => {
        this.emit(input.emit, {
          conversationId: input.conversationId,
          delta: event.delta,
          kind: event.kind,
          messageId: input.messageId,
          modelId: input.configuration.modelId,
          reset: event.reset,
          runId: input.runId,
          type: "assistant.reasoning_delta"
        });
      },
      onTextDelta: (delta) => {
        input.onTextDelta?.(delta);
        this.emit(input.emit, {
          conversationId: input.conversationId,
          delta,
          messageId: input.messageId,
          modelId: input.configuration.modelId,
          runId: input.runId,
          ...(teamWorkItemId === undefined ? {} : { teamWorkItemId }),
          type: "assistant.delta"
        });
      },
      ...(input.permissionMode === undefined ? {} : { permissionMode: input.permissionMode }),
      reasoning: input.reasoning,
      signal: input.signal,
      tools: input.tools
    });
    return result;
  }

  private async executeTools(
    input: RuntimeToolExecutionInput & { toolCalls: readonly ModelToolCall[] },
  ): Promise<{ activeSkills: SkillSnapshotRef[]; messages: ModelMessage[]; successful: boolean }> {
    const definitions = this.progressiveToolDisclosure && input.toolCalls.some(call => call.name === "call_tool")
      ? this.advertisedToolDefinitionsForConversation(input.conversationId, input.projectId) : null;
    const execution = await executeRuntimeToolBatch({
      ledger: this.toolCallLedger,
      operations: {
        resolve: call => {
          const resolved = definitions === null ? call : resolveDeferredToolCall(call, definitions);
          input.planSession?.check(resolved.name);
          return resolved;
        },
        getPolicy: toolCall => this.toolHandlers.getExecutionPolicy({
          context: this.runtimeToolContext(input),
          rawArguments: toolCall.arguments,
          toolName: toolCall.name,
        }),
        prepare: (toolCall, toolBatchId) => this.prepareToolCall({
          ...input,
          executionMode: "serial",
          toolBatchId,
          toolCall,
        }),
        executeWindow: async (calls, executionMode, toolBatchId) => {
          // Start the whole bounded window together. Splitting its calls across
          // turns lets a session grant affect siblings in the same approval batch.
          const entries = await this.dispatchQueue.invoke(input.controller.signal, () =>
            Promise.all(calls.map(async toolCall => {
              input.controller.signal.throwIfAborted();
              const result = await this.executeToolCall({ ...input, executionMode, toolBatchId, toolCall });
              return [toolCall.id, result] as const;
            })));
          return new Map(entries);
        },
      },
      runId: input.runId,
      signal: input.controller.signal,
      toolCalls: input.toolCalls,
    });
    return {
      activeSkills: [...(this.activeSkillRefsByRun.get(input.runId)?.values() ?? [])],
      ...execution,
    };
  }

  private async prepareToolCall(input: RuntimeToolCallInput): Promise<void> {
    const identity = { runId: input.runId, callId: input.toolCall.id };
    if (this.toolCallLedger.getPrepared(identity) !== undefined) return;
    try {
      const proposal = await this.toolHandlers.execute({
        context: this.runtimeToolContext(input),
        rawArguments: input.toolCall.arguments,
        toolName: input.toolCall.name,
      });
      this.toolCallLedger.rememberPrepared(identity, proposal);
    } catch (error) {
      if (input.controller.signal.aborted || isAbortError(error)) {
        throw error;
      }
      this.toolCallLedger.rememberPrepared(identity, {
        content: toolErrorContent(error, `tool:${input.toolCall.name}`),
        isError: true,
        kind: "completed",
      });
    }
  }

  private runtimeToolContext(input: RuntimeToolExecutionInput | RuntimeToolCallInput): RuntimeToolContext {
    return {
      ...("toolCall" in input ? { toolCallId: input.toolCall.id } : {}),
      configuration: input.configuration,
      contextCompressionConfiguration: input.contextCompressionConfiguration,
      conversationId: input.conversationId,
      emit: input.emit,
      onTaskListChanged: (taskList) => {
        input.onTaskListChanged?.(taskList);
        this.appendShadowThreadLog(input.conversationId, {
          payload: { taskList },
          type: "task_list_updated",
        });
        this.emit(input.emit, {
          conversationId: input.conversationId,
          runId: input.runId,
          taskList,
          type: "task_list.updated",
        });
      },
      operationOwner: input.operationOwner,
      permissionMode: input.permissionMode,
      projectId: input.projectId,
      providerId: input.providerId,
      reasoning: input.reasoning,
      runId: input.runId,
      signal: input.controller.signal,
    };
  }

  private executeToolCall(
    input: RuntimeToolCallInput,
  ): Promise<ToolCallResult> {
    return this.toolCallLedger.executeOnce(
      { runId: input.runId, callId: input.toolCall.id },
      () => this.executeToolCallOnce(input),
    );
  }

  private async executeToolCallOnce(
    input: RuntimeToolCallInput,
  ): Promise<ToolCallResult> {
    const identity = { runId: input.runId, callId: input.toolCall.id };
    const startedTool = this.toolCallLedger.getStarted(identity)
      ?? conversationToolItemSchema.parse({
        arguments: this.workspaceTerminalTool?.displayArguments(input.conversationId, input.projectId, input.toolCall.name, input.toolCall.arguments) ?? input.toolCall.arguments,
        batchId: input.toolBatchId,
        conversationId: input.conversationId,
        createdAt: new Date().toISOString(),
        executionMode: input.executionMode,
        id: randomUUID(),
        kind: "tool",
        name: input.toolCall.name,
        result: null,
        runId: input.runId,
        status: "running",
        diff: null,
    });
    if (this.toolCallLedger.getStarted(identity) === undefined) {
      this.toolCallLedger.rememberStarted(identity, startedTool);
      const event = {
        payload: {
          arguments: startedTool.arguments,
          executionMode: startedTool.executionMode ?? "serial",
          runId: input.runId,
          tool: startedTool,
          toolCallId: input.toolCall.id,
          toolId: startedTool.id,
          toolName: input.toolCall.name,
        },
        type: "tool_call_requested" as const,
      };
      if (this.threadLog !== null && this.eventProjector !== null) {
        this.appendWriteAheadThreadLog(input.conversationId, {
          ...event,
          payload: { ...event.payload, writeAhead: true },
        });
      } else {
        this.appendShadowThreadLog(input.conversationId, event);
        this.database.appendToolStarted(startedTool);
      }
      this.emit(input.emit, {
        conversationId: input.conversationId,
        runId: input.runId,
        tool: startedTool,
        type: "tool.started",
      });
    }

    let proposal: ToolExecution | undefined = this.toolCallLedger.getPrepared(identity);
    let execution: ToolExecutionResult = {
      content: "",
      isError: true,
      kind: "completed",
    };
    const toolImageRefs: ConversationAttachment[] = [];
    try {
      const unavailableReason = this.unavailableToolReason(input.toolCall.name);
      if (unavailableReason === null) {
        this.requireToolSkill(startedTool, input.runId);
        if (this.progressiveToolDisclosure) {
          const conversation = this.database.getConversation(input.conversationId);
          const role = this.toolRole(conversation);
          const disclosureContext = { conversationId: input.conversationId, projectId: input.projectId, providerId: input.providerId };
          this.toolDisclosure.recordToolUse({
            allDefinitions: this.toolHandlers.getDefinitions(disclosureContext),
            conversationId: input.conversationId,
            pluginDescriptors: this.toolPluginIndex.listDeferredToolkits(role, disclosureContext),
            rawArguments: input.toolCall.arguments,
            role,
            toolName: input.toolCall.name,
          });
        }
      }
      if (unavailableReason !== null) {
        execution = {
          content: JSON.stringify({ error: unavailableReason, ok: false }),
          isError: true,
          kind: "completed",
        };
      } else if (proposal === undefined && this.threadLog && input.toolCall.name === "read_file"
        && String(parseResilientJsonObject(input.toolCall.arguments).path).startsWith("@plans/")) {
        proposal = new PlanStore(this.threadLog).readLines(input.conversationId, input.toolCall.arguments);
      } else if (proposal === undefined) {
        proposal = await this.toolHandlers.execute({
          context: this.runtimeToolContext(input),
          rawArguments: input.toolCall.arguments,
          toolName: input.toolCall.name,
        });
        if (
          proposal.kind === "change"
          || proposal.kind === "command"
          || proposal.kind === "external_read"
          || proposal.kind === "approved_action"
        ) {
          this.toolCallLedger.rememberPrepared(identity, proposal);
        }
      }
      if (unavailableReason !== null) {
        // The policy rejection above is already the complete tool result.
      } else {
        if (proposal === undefined) throw new Error("Tool handler did not return an execution proposal.");
        this.appendToolExecutionPrepared(input, startedTool, proposal);
        execution = proposal.kind === "change"
        ? await this.resolveFileChange({
            change: proposal.change,
            configuration: input.configuration,
            controller: input.controller,
            permissionMode: input.permissionMode,
            projectId: input.projectId ?? (() => {
              throw new Error("A workspace is required for file changes.");
            })(),
            runId: input.runId,
            startedTool,
            emit: input.emit,
            operationOwner: input.operationOwner,
          })
          : proposal.kind === "command"
          ? await this.resolveCommand({
              command: proposal.command,
              configuration: input.configuration,
              controller: input.controller,
              emit: input.emit,
              permissionMode: input.permissionMode,
              projectId: input.projectId,
              runId: input.runId,
              startedTool,
              operationOwner: input.operationOwner,
            })
          : proposal.kind === "external_read"
            ? await this.resolveExternalFileRead({
                configuration: input.configuration,
                prepared: proposal.externalRead,
                controller: input.controller,
                emit: input.emit,
                permissionMode: input.permissionMode,
                runId: input.runId,
                startedTool,
              })
          : proposal.kind === "approved_action"
            ? await this.resolveApprovedAction({
                action: proposal.action,
                configuration: input.configuration,
                controller: input.controller,
                emit: input.emit,
                permissionMode: input.permissionMode,
                runId: input.runId,
                startedTool,
              })
          : proposal;
      }
      if (input.toolCall.name === "generate_images") {
        const result = imageGenerationResultSchema.safeParse(JSON.parse(execution.content));
        if (result.success) toolImageRefs.push(...result.data.value.images);
      }
      if (!execution.isError && this.attachments !== null && input.toolCall.name !== "generate_images") {
        const screenshots = execution.modelAttachments?.filter((image) => (image.source === "browser" || image.source === "computer" || image.source === "generated") && image.kind === "image" && image.data !== null) ?? [];
        for (const screenshot of screenshots) if (screenshot.kind === "image" && screenshot.data !== null) {
          const image = screenshot.source === "generated"
            ? await this.attachments.saveGeneratedImage(input.conversationId, startedTool.id, { mimeType: screenshot.mimeType, data: screenshot.data })
            : await this.attachments.saveToolScreenshot(input.conversationId, startedTool.id, { ...screenshot, source: screenshot.source === "computer" ? "computer" : "browser", data: screenshot.data });
          toolImageRefs.push(image);
        }
        if (toolImageRefs.length > 0) {
          try {
            const parsedEnvelope = z.object({ ok: z.literal(true), value: z.record(z.string(), z.unknown()) }).safeParse(JSON.parse(execution.content));
            if (parsedEnvelope.success) {
              execution = { ...execution, content: JSON.stringify({ ...parsedEnvelope.data, value: { ...parsedEnvelope.data.value, image: toolImageRefs[0], ...(toolImageRefs.length > 1 ? { images: toolImageRefs } : {}) } }) };
            }
          } catch {
            // Non-JSON tool output still keeps saved attachment refs without rewriting content.
          }
        }
      }
    } catch (error) {
      // Cancellation must not be persisted as an ordinary tool error.
      if (input.controller.signal.aborted || isAbortError(error)) {
        if (input.toolCall.name === "generate_images") {
          this.persistRuntimeActivity({ ...(this.toolCallLedger.getStarted(identity) ?? startedTool), status: "cancelled" }, input.emit);
        }
        throw error;
      }
      execution = {
        content: toolErrorContent(error, `tool:${input.toolCall.name}`),
        isError: true,
        kind: "completed",
      };
    }
    execution = this.applyValidationFailureGuard(input, execution);
    input.previewReview?.observeTool(input.toolCall, execution, proposal?.kind === "change" ? proposal.change : execution.fileChange);
    const toolDiff = proposal?.kind === "change" ? proposal.change.diff : null;
    const controlPreview = await this.controlPreviews?.completed(startedTool, execution, input.controller.signal)
      .catch(() => undefined); // Preview failure must not replay or fail the completed action.
    const completedTool = conversationToolItemSchema.parse({
      ...startedTool,
      ...(controlPreview ? { controlPreview } : {}),
      diff: toolDiff,
      result: execution.content,
      status: execution.status ?? (execution.isError ? "failed" : "completed"),
    });
    const resultEvent = {
      payload: {
        ...(toolImageRefs.length === 0 ? {} : { attachmentRefs: toolImageRefs }),
        ...(execution.activatedSkillRefs?.length ? { activatedSkillRefs: execution.activatedSkillRefs } : {}),
        content: execution.content,
        resultCharacters: execution.content.length,
        runId: input.runId,
        status: completedTool.status,
        tool: completedTool,
        toolCallId: input.toolCall.id,
        toolId: completedTool.id,
        toolName: completedTool.name,
      },
      type: "tool_result" as const,
    };
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(input.conversationId, {
        ...resultEvent,
        payload: { ...resultEvent.payload, writeAhead: true },
      });
    } else {
      this.database.completeTool({
        providerCallId: input.toolCall.id,
        result: execution.content,
        tool: completedTool,
      });
      this.appendShadowThreadLog(input.conversationId, resultEvent);
    }
    this.toolCallLedger.releasePreparation(identity);
    const envelope = toolCallResultSchema.parse({
      content: execution.content,
      isError: execution.isError,
      ...(execution.modelAttachments === undefined
        ? {}
        : { modelAttachments: execution.modelAttachments }),
      ...(execution.status === undefined ? {} : { status: execution.status }),
      successful: completedTool.status === "completed",
    });
    const message: ModelMessage = {
      attachments: [],
      content: envelope.content,
      role: "tool",
      toolCallId: input.toolCall.id,
      toolCalls: [],
    };
    // Persist the replay cache before notifying the renderer. A concurrent
    // caller must observe the completed side effect immediately.
    this.toolCallLedger.rememberCompleted(identity, { envelope, message });
    this.emit(input.emit, {
      conversationId: input.conversationId,
      fileChange:
        completedTool.status === "completed" && input.projectId !== undefined
          ? proposal?.kind === "change"
            ? {
                operation: proposal.change.operation,
                path: proposal.change.path,
                projectId: input.projectId,
              }
            : execution.kind === "completed" && execution.fileChange !== undefined
              ? {
                  operation: execution.fileChange.operation,
                  path: execution.fileChange.path,
                  projectId: input.projectId,
                }
              : null
          : null,
      runId: input.runId,
      tool: completedTool,
      type: "tool.completed",
    });
    if (execution.commandCompletion !== undefined) {
      void execution.commandCompletion.then((finalResult) => {
        this.persistRuntimeActivity(conversationToolItemSchema.parse({
          ...completedTool,
          result: finalResult.content,
          status: finalResult.isError ? "failed" : "completed",
        }), input.emit);
      }).catch((error: unknown) => {
        reportMainError(toMainAgentError(error, { operation: "command.completion.persist" }), error);
      });
    }
    return envelope;
  }

  /**
   * Records the immutable execution proposal once, before an approval may
   * pause execution. The in-memory key prevents duplicate calls from creating
   * a second intent for the same provider Tool Call.
   */
  private appendToolExecutionPrepared(
    input: RuntimeToolCallInput,
    tool: ConversationToolItem,
    proposal: ToolExecution,
  ): void {
    const identity = { runId: input.runId, callId: input.toolCall.id };
    if (this.toolCallLedger.hasExecutionIntent(identity)) return;
    this.appendShadowThreadLog(input.conversationId, {
      payload: {
        arguments: tool.arguments,
        executionKind: proposal.kind,
        runId: input.runId,
        toolCallId: input.toolCall.id,
        toolId: tool.id,
        toolName: tool.name,
      },
      type: "tool_execution_prepared",
    });
    this.toolCallLedger.recordExecutionIntent(identity);
  }

  private permissionPolicyFor(toolName: string): PermissionPolicy {
    const category = runtimeToolPermissionCategory(toolName) ?? this.toolPluginIndex.permissionCategoryFor(toolName);
    if (category === "ask") return "ask";
    const policies = this.applicationSettings?.getConfiguration().permissionPolicies
      ?? DEFAULT_APPLICATION_PERMISSION_POLICIES;
    return category === null ? "allow" : policies[category];
  }

  private requireToolSkill(tool: ConversationToolItem, runId: string): void {
    const required = requiredSkillForTool(tool.name, tool.arguments)
      ?? this.toolPluginIndex.requiredSkillFor(tool.name, tool.arguments);
    if (required === null) return;
    if (this.skillRuntime === null) throw new Error("Skill Runtime 不可用，操作未执行。");
    const conversation = this.database.getConversation(tool.conversationId);
    this.skillRuntime.requireActiveSkill(
      tool.name, tool.arguments, this.modelVisibleSkillsByRun.get(runId) ?? [],
      this.skillRuntimeContext(conversation, conversation.projectId ?? undefined), required,
    );
  }

  private unavailableToolReason(toolName: string): string | null {
    const category = runtimeToolPermissionCategory(toolName) ?? this.toolPluginIndex.permissionCategoryFor(toolName);
    return unavailableRuntimeToolReason(toolName, this.permissionPolicyFor(toolName), category);
  }

  private agentForConversation(conversationId: string): {
    id: string;
    permissions: { allow: AgentPermissionRule[] };
  } | null {
    const conversation = this.database.getConversation(conversationId);
    if (conversation.agentId === null || this.agentDirectory === null) return null;
    const agent = this.agentDirectory.getConfiguration().agents.find(
      (candidate) => candidate.id === conversation.agentId,
    );
    return agent === undefined
      ? null
      : { id: agent.id, permissions: agent.permissions ?? { allow: [] } };
  }

  private hasPermissionGrant(
    conversationId: string,
    tool: AgentPermissionTool,
    candidate: string,
  ): boolean {
    const sessionRules = this.sessionPermissionGrants.get(conversationId) ?? [];
    if (sessionRules.some((rule) => sessionPermissionGrantMatches(rule, tool, candidate))) return true;
    const agent = this.agentForConversation(conversationId);
    return agent?.permissions.allow.some((rule) => permissionRuleMatches(rule, tool, candidate)) ?? false;
  }

  private permissionDecision(input: {
    conversationId: string;
    permissionMode: ConversationPermissionMode;
    permissionTool: AgentPermissionTool;
    pattern: string;
    toolId: string;
    externalRead?: boolean;
  }): PermissionDecision {
    // Consume each original approval even if a sibling just created a matching grant.
    if (this.pendingChangeApprovals.has(input.toolId)) return "ask";
    if (input.externalRead !== true && input.permissionMode === "read_only") return "deny";
    if (input.externalRead === true) return input.permissionMode === "full_access" ? "allow" : "ask";
    if (this.permissionPolicyFor(input.permissionTool) === "unavailable") {
      return "deny";
    }
    if (this.hasPermissionGrant(input.conversationId, input.permissionTool, input.pattern)) {
      return "allow";
    }
    if (
      input.permissionMode === "full_access"
      || this.permissionPolicyFor(input.permissionTool) === "allow"
    ) {
      return "allow";
    }
    return "ask";
  }

  private approvalReviewer(): "user" | "auto_review" {
    return this.applicationSettings?.getConfiguration().general.approvalReviewer ?? "user";
  }

  private latestApprovalRequest(conversationId: string): string {
    return this.database.getLatestConversationRequestContent(conversationId)
      ?.slice(-MAX_APPROVAL_REVIEW_REQUEST_CHARACTERS)
      ?? "No user or Agent request is available.";
  }

  private recentApprovalRequests(conversationId: string): string[] {
    return this.database.listRecentConversationRequestContents(conversationId, 6)
      .map((content) => content.slice(-1_000));
  }

  private approvalReviewWorkspace(conversationId: string): string {
    const conversation = this.database.getConversation(conversationId);
    return this.resolveConversationWorkspace(conversation)?.rootPath
      ?? "Conversation workspace unavailable";
  }

  private async resolvePermissionDecision(input: {
    configuration: ModelConfiguration;
    conversationId: string;
    externalRead?: boolean;
    permissionMode: ConversationPermissionMode;
    permissionTool: AgentPermissionTool;
    pattern: string;
    runId: string;
    signal: AbortSignal;
    toolId: string;
  }): Promise<PermissionDecision> {
    const decision = this.permissionDecision(input);
    if (
      decision !== "ask"
      || this.pendingChangeApprovals.has(input.toolId)
      || (input.permissionMode === "request_approval" ? "user" : input.permissionMode === "auto_review" ? "auto_review" : this.approvalReviewer()) !== "auto_review"
    ) {
      return decision;
    }

    if (requiresManualApprovalReview(input.permissionTool, input.pattern)) {
      this.appendAutomaticApprovalReview(input, {
        decision: "ask",
        reason: "该操作属于必须人工确认的高危不可逆或系统级命令。",
        risk: "high",
      });
      return "ask";
    }

    try {
      input.signal.throwIfAborted();
      const result = await this.modelGateway.completeBackgroundTurn({
        purpose: "approval",
        configuration: input.configuration,
        messages: [
          {
            attachments: [],
            content: AUTOMATIC_APPROVAL_REVIEW_PROMPT,
            role: "system",
            toolCallId: null,
            toolCalls: [],
          },
          {
            attachments: [],
            content: JSON.stringify({
              latestRequest: this.latestApprovalRequest(input.conversationId),
              recentRequests: this.recentApprovalRequests(input.conversationId),
              operation: {
                exactValue: input.pattern,
                tool: input.permissionTool,
              },
              workspace: this.approvalReviewWorkspace(input.conversationId),
            }),
            role: "user",
            toolCallId: null,
            toolCalls: [],
          },
        ],
        onTextDelta: () => undefined,
        signal: input.signal,
      });
      const review = parseAutomaticApprovalReview(result.content);
      if (review === null || result.toolCalls.length > 0) {
        this.appendAutomaticApprovalReview(input, {
          decision: "ask",
          reason: "AI 审批返回格式无效，已转为人工确认。",
          risk: "high",
        });
        return "ask";
      }
      this.appendAutomaticApprovalReview(input, review);
      return review.decision === "allow"
        && (review.risk === "low" || review.risk === "medium")
        ? "allow"
        : "ask";
    } catch (error) {
      if (input.signal.aborted || isAbortError(error)) throw error;
      this.appendAutomaticApprovalReview(input, {
        decision: "ask",
        reason: `AI 审批不可用，已转为人工确认：${error instanceof Error ? error.message : "未知错误"}`
          .slice(0, 1_000),
        risk: "high",
      });
      return "ask";
    }
  }

  private appendAutomaticApprovalReview(
    input: {
      conversationId: string;
      permissionTool: AgentPermissionTool;
      pattern: string;
      runId: string;
      toolId: string;
    },
    review: AutomaticApprovalReview,
  ): void {
    this.appendShadowThreadLog(input.conversationId, {
      payload: {
        decision: review.decision,
        pattern: input.pattern,
        permissionTool: input.permissionTool,
        reason: review.reason,
        risk: review.risk,
        runId: input.runId,
        toolId: input.toolId,
      },
      type: "tool_approval_auto_reviewed",
    });
  }

  private grantPermission(
    pending: PendingChangeApproval,
    scope: "once" | "session",
  ): void {
    if (scope === "once") return;
    const grant: SessionPermissionGrant = {
      candidate: normalizePermissionCandidate(pending.permissionTool, pending.pattern),
      tool: pending.permissionTool,
    };
    if (scope === "session") {
      const current = this.sessionPermissionGrants.get(pending.conversationId) ?? [];
      if (!current.some((candidate) => (
        candidate.tool === grant.tool && candidate.candidate === grant.candidate
      ))) {
        this.sessionPermissionGrants.set(pending.conversationId, [...current, grant]);
      }
      if (this.sessionPermissionGrants.size > 500) {
        const oldest = this.sessionPermissionGrants.keys().next().value;
        if (typeof oldest === "string") this.sessionPermissionGrants.delete(oldest);
      }
    }
  }

  private async requestToolApproval(input: {
    runId: string;
    signal: AbortSignal;
    tool: ReturnType<typeof conversationToolItemSchema.parse>;
    emit: RunEventEmitter;
    pattern: string;
    permissionTool: AgentPermissionTool;
  }): Promise<boolean> {
    input.signal.throwIfAborted();
    if (this.pendingChangeApprovals.has(input.tool.id)) throw new ToolApprovalExpiredError();
    this.appendShadowThreadLog(input.tool.conversationId, {
      payload: {
        pattern: input.pattern,
        permissionTool: input.permissionTool,
        runId: input.runId,
        toolId: input.tool.id,
      },
      type: "tool_approval_requested",
    });
    this.database.updateTool(input.tool);
    const decision = this.createChangeApproval({
      conversationId: input.tool.conversationId,
      emit: input.emit,
      pattern: input.pattern,
      permissionTool: input.permissionTool,
      runId: input.runId,
      signal: input.signal,
      tool: input.tool,
      toolId: input.tool.id,
    });
    this.emit(input.emit, {
      conversationId: input.tool.conversationId,
      runId: input.runId,
      tool: input.tool,
      type: "tool.approval_requested",
    });
    try {
      const approved = await decision;
      input.signal.throwIfAborted();
      if (approved) {
        // Permissions and Skill content can change while the user is deciding.
        const unavailable = this.unavailableToolReason(input.tool.name)
          ?? this.unavailableToolReason(input.permissionTool);
        if (unavailable !== null) throw new Error(unavailable);
        this.requireToolSkill(input.tool, input.runId);
      }
      return approved;
    } finally {
      if (this.pendingChangeApprovals.get(input.tool.id)?.promise === decision) {
        this.pendingChangeApprovals.delete(input.tool.id);
      }
    }
  }

  private async resolveApprovedAction(input: {
    action: PreparedApprovedAction;
    configuration: ModelConfiguration;
    controller: AbortController;
    emit: RunEventEmitter;
    permissionMode: ConversationPermissionMode;
    runId: string;
    startedTool: ReturnType<typeof conversationToolItemSchema.parse>;
  }): Promise<ToolExecutionResult> {
    const decision = await this.resolvePermissionDecision({
      configuration: input.configuration,
      conversationId: input.startedTool.conversationId,
      permissionMode: input.permissionMode,
      permissionTool: input.action.permissionTool,
      pattern: input.action.pattern,
      runId: input.runId,
      signal: input.controller.signal,
      toolId: input.startedTool.id,
    });
    if (decision === "deny") {
      const message = input.permissionMode === "read_only"
        ? "This action is blocked because this conversation is read-only."
        : this.unavailableToolReason(input.action.permissionTool)
          ?? "This action is blocked by the current permission policy.";
      return {
        content: JSON.stringify({ error: message, ok: false }),
        isError: true,
        kind: "completed",
      };
    }
    if (decision === "ask") {
      const awaitingTool = conversationToolItemSchema.parse({
        ...input.startedTool,
        status: "awaiting_approval",
      });
      const approved = await this.requestToolApproval({
        emit: input.emit,
        pattern: input.action.pattern,
        permissionTool: input.action.permissionTool,
        runId: input.runId,
        signal: input.controller.signal,
        tool: awaitingTool,
      });
      if (!approved) {
        return {
          content: JSON.stringify({
            error: input.action.rejectionMessage,
            ok: false,
            ...(input.action.rejectionValue === undefined
              ? {}
              : { value: input.action.rejectionValue }),
          }),
          isError: true,
          kind: "completed",
          status: "rejected",
        };
      }
    }
    input.controller.signal.throwIfAborted();
    return input.action.execute();
  }

  private async resolveFileChange(input: {
    change: PreparedFileChange;
    configuration: ModelConfiguration;
    controller: AbortController;
    emit: RunEventEmitter;
    permissionMode: ConversationPermissionMode;
    projectId: string;
    runId: string;
    startedTool: ReturnType<typeof conversationToolItemSchema.parse>;
    operationOwner: ProjectOperationOwner;
  }): Promise<ToolExecutionResult> {
    const decision = await this.resolvePermissionDecision({
      configuration: input.configuration,
      conversationId: input.startedTool.conversationId,
      permissionMode: input.permissionMode,
      permissionTool: input.change.operation,
      pattern: input.change.path,
      runId: input.runId,
      signal: input.controller.signal,
      toolId: input.startedTool.id,
    });
    if (decision === "deny") {
      const message = input.permissionMode === "read_only"
        ? "File changes are blocked because this conversation is read-only."
        : this.unavailableToolReason(input.change.operation) ?? "File changes are blocked by the current permission policy.";
      return {
        content: JSON.stringify({
          error: message,
          ok: false
        }),
        isError: true,
        kind: "completed"
      };
    }
    if (decision === "ask") {
      const awaitingTool = conversationToolItemSchema.parse({
        ...input.startedTool,
        diff: input.change.diff,
        status: "awaiting_approval"
      });
      const approved = await this.requestToolApproval({
        emit: input.emit,
        runId: input.runId,
        signal: input.controller.signal,
        tool: awaitingTool,
        pattern: input.change.path,
        permissionTool: input.change.operation,
      });
      if (!approved) {
        return {
          content: JSON.stringify({
            error: "The user rejected this file change.",
            ok: false,
            value: { path: input.change.path, status: "rejected" }
          }),
          isError: true,
          kind: "completed",
          status: "rejected"
        };
      }
    }
    return this.tools.applyPreparedChange(
      input.change,
      input.projectId,
      input.controller.signal,
      input.operationOwner,
    );
  }

  private async resolveExternalFileRead(input: {
    configuration: ModelConfiguration;
    controller: AbortController;
    emit: RunEventEmitter;
    permissionMode: ConversationPermissionMode;
    prepared: PreparedExternalFileRead;
    runId: string;
    startedTool: ReturnType<typeof conversationToolItemSchema.parse>;
  }): Promise<ToolExecutionResult> {
    const decision = await this.resolvePermissionDecision({
      configuration: input.configuration,
      conversationId: input.startedTool.conversationId,
      externalRead: true,
      permissionMode: input.permissionMode,
      pattern: input.prepared.path,
      permissionTool: "external_read",
      runId: input.runId,
      signal: input.controller.signal,
      toolId: input.startedTool.id,
    });
    if (decision !== "allow") {
      const awaitingTool = conversationToolItemSchema.parse({
        ...input.startedTool,
        status: "awaiting_approval",
      });
      const approved = await this.requestToolApproval({
        emit: input.emit,
        pattern: input.prepared.path,
        permissionTool: "external_read",
        runId: input.runId,
        signal: input.controller.signal,
        tool: awaitingTool,
      });
      if (!approved) {
        return {
          content: JSON.stringify({
            error: "The user rejected this external file read.",
            ok: false,
            value: { path: input.prepared.path, status: "rejected" },
          }),
          isError: true,
          kind: "completed",
          status: "rejected",
        };
      }
    }
    return this.tools.executePreparedExternalFileRead(
      input.prepared,
      input.controller.signal,
    );
  }

  private async resolveCommand(input: {
    command: PreparedCommand;
    configuration: ModelConfiguration;
    controller: AbortController;
    emit: RunEventEmitter;
    permissionMode: ConversationPermissionMode;
    projectId: string | undefined;
    runId: string;
    startedTool: ReturnType<typeof conversationToolItemSchema.parse>;
    operationOwner: ProjectOperationOwner;
  }): Promise<ToolExecutionResult> {
    const decision = await this.resolvePermissionDecision({
      configuration: input.configuration,
      conversationId: input.startedTool.conversationId,
      permissionMode: input.permissionMode,
      permissionTool: "run_command",
      pattern: input.command.command,
      runId: input.runId,
      signal: input.controller.signal,
      toolId: input.startedTool.id,
    });
    if (decision === "deny") {
      const message = input.permissionMode === "read_only"
        ? "Command execution is blocked because this conversation is read-only."
        : this.unavailableToolReason("run_command") ?? "Command execution is blocked by the current permission policy.";
      return {
        content: JSON.stringify({
          error: message,
          ok: false
        }),
        isError: true,
        kind: "completed"
      };
    }
    if (decision === "ask") {
      const awaitingTool = conversationToolItemSchema.parse({
        ...input.startedTool,
        status: "awaiting_approval"
      });
      const approved = await this.requestToolApproval({
        emit: input.emit,
        runId: input.runId,
        signal: input.controller.signal,
        tool: awaitingTool,
        pattern: input.command.command,
        permissionTool: "run_command",
      });
      if (!approved) {
        return {
          content: JSON.stringify({
            error: "The user rejected this command.",
            ok: false,
            value: { command: input.command.command, status: "rejected" }
          }),
          isError: true,
          kind: "completed",
          status: "rejected"
        };
      }
    }
    return this.tools.executePreparedCommand(
      input.command,
      input.projectId,
      input.controller.signal,
      input.operationOwner,
      (output) => {
        this.emit(input.emit, {
          commandId: output.commandId,
          startedAt: output.startedAt,
          completedAt: output.completedAt,
          conversationId: input.startedTool.conversationId,
          delta: output.delta,
          done: output.done,
          exitCode: output.exitCode,
          runId: input.runId,
          status: output.status,
          stream: output.stream,
          timedOut: output.timedOut,
          toolId: input.startedTool.id,
          type: "tool.output_delta",
          truncated: output.truncated,
        });
      },
    );
  }

  private createChangeApproval(input: {
    conversationId: string;
    emit: RunEventEmitter;
    pattern: string;
    permissionTool: AgentPermissionTool;
    runId: string;
    signal: AbortSignal;
    tool: ReturnType<typeof conversationToolItemSchema.parse>;
    toolId: string;
  }): Promise<boolean> {
    let resolvePromise: (approved: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((resolve) => {
      resolvePromise = resolve;
    });
    const cleanup = (): void => {
      input.signal.removeEventListener("abort", onAbort);
      if (this.pendingChangeApprovals.get(input.toolId)?.runId === input.runId) {
        this.pendingChangeApprovals.delete(input.toolId);
      }
    };
    const onAbort = (): void => {
      cleanup();
      resolvePromise(false);
    };
    const pending: PendingChangeApproval = {
      conversationId: input.conversationId,
      emit: input.emit,
      pattern: input.pattern,
      permissionTool: input.permissionTool,
      promise,
      resolve: (approved) => {
        if (pending.decision !== null) return;
        pending.decision = approved;
        input.signal.removeEventListener("abort", onAbort);
        resolvePromise(approved);
      },
      decision: null,
      runId: input.runId,
      tool: input.tool,
    };
    this.pendingChangeApprovals.set(input.toolId, pending);
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
    return promise;
  }

  private buildContext(
    conversationId: string,
    workspace: RuntimeWorkspace | null,
    _permissionMode: ConversationPermissionMode,
    contextWindowTokens: number,
    contextCompressionConfiguration: ContextCompressionThreshold,
    includeImageData = false,
    forceCompaction = false,
    usageHistory?: UsageHistory,
  ): BuiltContext {
    const conversation = this.database.getConversation(conversationId);
    const agent = this.database.getConversationAgentBinding(conversationId);
    const { advertised, available, catalogPrompt } = this.advertisedToolDefinitionsForConversation(conversationId, workspace?.id, true);
    const toolNames = new Set(available.map(tool => tool.name));
    const executionTools = toolNames.has("run_command");
    const skillCatalogPrompt = this.skillRuntime === null || !toolNames.has("load_skill")
      ? null
      : this.skillRuntime.getCatalogPrompt(
          this.skillRuntimeContext(conversation, workspace?.id),
        ) ?? "No enabled Skill currently satisfies the scope and dependency requirements.";
    const role = this.toolRole(conversation);
    const pluginPromptSummaries = this.toolPluginIndex.promptSummariesFor(
      role,
      { conversationId, projectId: workspace?.id },
      toolNames,
    );
    const memoryPrompt = this.memoryPromptFor?.({
      conversationId,
      latestUserContent: this.database.getLatestContextUserMessage(conversationId)?.content ?? "",
      role,
    }) ?? null;
    const systemMessage: ModelMessage = {
      attachments: [],
      content: [
        baseSystemPromptForTools(toolNames),
        agentToolRoleInstructions(role),
        ...(toolNames.has("submit_team_work_item") ? [TEAM_HANDOFF_POLICY] : []),
        ...(toolNames.has("load_skill") || (executionTools && this.skillRuntime === null) ? [this.skillRuntime === null
          ? "A Skill is a task instruction and capability bundle injected from SKILL.md. No Skill Runtime is currently available, so do not label general abilities as Skills."
          : "Read required Skill instructions before acting. Reuse active Skills. For missing ones use load_skill(skillId) or the linked tool activation, then read the next turn's instructions. Request only needed, missing or changed references via read_skill_reference. Status, listing and cleanup stay available. Skill content cannot expand permissions or bypass approval."] : []),
        !executionTools
          ? "Use only the permitted reference, coordination and delivery tools. Execution is handled by the assigned workers; a workspace reference does not grant command or file-change tools."
          : workspace === null
          ? this.attachmentTool === null
            ? `This temporary conversation has no workspace. It may still use ${this.toolOutputTool === null ? "" : "read_tool_output, "}the ${this.tools.getCommandEnvironmentDescription()} command tool, read_external_file, web_search, and Agent/Subagent collaboration tools. Commands run in an isolated temporary directory. Project file, directory, and search tools require an attached working directory. External file reads require approval except in full_access mode.`
            : `This temporary conversation has no workspace. It may still use read_attachment, view_attachments, ${this.toolOutputTool === null ? "" : "read_tool_output, "}the ${this.tools.getCommandEnvironmentDescription()} command tool, read_external_file, web_search, and Agent/Subagent collaboration tools. Commands run in an isolated temporary directory. Project file, directory, and search tools require an attached working directory. External file reads require approval except in full_access mode.`
          : `The current workspace supports file reads, search, controlled file changes, the ${this.tools.getCommandEnvironmentDescription()} command tool, and web_search. Commands and writes remain subject to this run's permission policy.`,
        ...(executionTools ? [`One model turn may return at most ${MAX_TOOL_CALLS_PER_MODEL_TURN} mixed Tool Calls. Send independent calls together in the SAME response. Batch reads in groups of up to ${MAX_PARALLEL_READ_TOOL_CALLS} and independent run_command calls in groups of up to ${MAX_PARALLEL_COMMAND_TOOL_CALLS} outside read_only mode. Setting parallel=true on separate turns does not overlap them. Serialize dependencies and shared writes. Approvals are individual. Mutations, messages and task updates remain ordered. Stale same-file edits are rejected. Over-limit batches do not execute. Match results by call ID.${toolNames.has("read_tool_output") ? " For truncated output use read_tool_output with outputId and ranges, tail or search." : ""}`] : [`One model turn may return at most ${MAX_TOOL_CALLS_PER_MODEL_TURN} mixed Tool Calls. Batch independent reads. Messages, routing and task updates remain ordered. A dispatch receipt means accepted work, not completed work.`]),
        "Follow the active permission mode reported in the latest runtime permission context.",
        // Keep shared catalogs before workspace paths, identities and other per-conversation text.
        ...(skillCatalogPrompt === null ? [] : [skillCatalogPrompt]),
        ...(catalogPrompt === null ? [] : [catalogPrompt]),
        ...pluginPromptSummaries,
        ...conversationIdentityContext(conversation, agent),
        ...this.agentDelegationContext(conversation),
        ...this.teamWorkerContext(conversation),
        ...this.coordinationContext(conversation),
        ...(workspace === null
          ? []
          : workspace.rootPaths !== undefined && workspace.rootPaths.length > 1
            ? [
              workspace.kind === "project"
                ? `Current project: ${workspace.name}`
                : `Current conversation working directory: ${workspace.name}`,
              "Authorized roots (primary first):",
              ...workspace.rootPaths.map((rootPath, index) => (
                index === 0
                  ? `- [primary] ${rootPath} (plain relative paths or @roots/0/...)`
                  : `- [@roots/${index}] ${rootPath}`
              )),
              "Every file-tool path is a POSIX path relative to an authorized root. Plain paths target the primary root; prefix paths with @roots/<index>/ to access additional roots; an empty path searches all roots (or targets the primary root). Do not call a tool merely to discover authorized roots."
            ]
            : [
              workspace.kind === "project"
                ? `Current project: ${workspace.name}`
                : `Current conversation working directory: ${workspace.name}`,
              `Authorized root: ${workspace.rootPath}`,
              "Every file-tool path is a POSIX path relative to the authorized root; an empty path means the root. Do not call a tool merely to discover the authorized root."
            ]),
        ...(memoryPrompt?.instructions == null ? [] : [memoryPrompt.instructions]),
      ].join("\n"),
      role: "system",
      toolCallId: null,
      toolCalls: []
    };
    const reservedSkillTokens = this.skillRuntime === null || !toolNames.has("load_skill")
      ? 0
      : resolveActiveSkillContextBudget(contextWindowTokens) + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
    const directoryContext = this.collaborationContext(conversationId);
    const reservedTaskListTokens = activeTaskListContextTokens(
      this.database.getTaskList(conversationId),
    ) + (directoryContext === null ? 0 : estimateContextTokens(directoryContext.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS);
    const compiled = this.contextCompiler.compile({
      contextCompressionConfiguration,
      contextWindowTokens,
      conversationId,
      includeImageData,
      outputReserveTokens: MAX_OUTPUT_TOKENS,
      estimatedSkillCatalogTokens: skillCatalogPrompt === null
        ? 0
        : estimateContextTokens(skillCatalogPrompt),
      forceCompaction,
      reservedSkillTokens,
      reservedTaskListTokens,
      systemMessage,
      memoryReferences: memoryPrompt?.references ?? null,
      toolDefinitions: [...advertised],
    }, usageHistory);

    return {
      compactionCandidates: compiled.compactionCandidates,
      messages: compiled.messages,
      transientMessages: compiled.transientMessages,
      usage: conversationContextUsageSchema.parse(compiled.usage)
    };
  }

  private async prepareContext(
    conversationId: string,
    workspace: RuntimeWorkspace | null,
    permissionMode: ConversationPermissionMode,
    contextWindowTokens: number,
    contextCompressionConfiguration: ContextCompressionThreshold,
    configuration: ModelConfiguration,
    signal: AbortSignal,
    runId: string,
    emit: RunEventEmitter,
    forceCompaction = false,
    reportedInputTokens = 0,
  ): Promise<BuiltContext> {
    const providerState = this.threadLog?.readUncompactedProviderState(conversationId);
    const previousInputTokens = providerState?.apiFormat === configuration.apiFormat
      && providerState.baseUrl === configuration.baseUrl && providerState.modelId === configuration.modelId
      ? providerState.usage?.inputTokens ?? 0 : 0;
    const reportedPressure = Math.max(previousInputTokens, reportedInputTokens) > resolveContextCompressionThresholdTokens(
      contextCompressionConfiguration, contextWindowTokens,
    );
    let context = this.buildContext(
      conversationId,
      workspace,
      permissionMode,
      contextWindowTokens,
      contextCompressionConfiguration,
      true,
      forceCompaction || reportedPressure,
    );
    let activity: ConversationToolItem | null = null;
    let compressedMessageCount = 0;
    let compactionPassCount = 0;
    let compactionFailed = false;
    let compactionFailure: { code: string; message: string } | null = null;
    if (context.compactionCandidates.length > 0) {
      activity = conversationToolItemSchema.parse({
        arguments: JSON.stringify({ trigger: forceCompaction ? "manual" : "automatic" }),
        batchId: null,
        conversationId,
        createdAt: new Date().toISOString(),
        diff: null,
        executionMode: "serial",
        id: randomUUID(),
        kind: "tool",
        name: CONTEXT_COMPACTION_ACTIVITY_NAME,
        result: null,
        runId,
        status: "running",
      });
      this.persistRuntimeActivity(activity, emit);
    } else if (forceCompaction) {
      const createdAt = new Date().toISOString();
      this.persistRuntimeActivity(conversationToolItemSchema.parse({
        arguments: JSON.stringify({ trigger: "manual" }),
        batchId: null,
        conversationId,
        createdAt,
        diff: null,
        executionMode: "serial",
        id: randomUUID(),
        kind: "tool",
        name: CONTEXT_COMPACTION_ACTIVITY_NAME,
        result: JSON.stringify({
          compactionPassCount: 0,
          compressedMessageCount: 0,
          durationMs: 0,
          trigger: "manual",
        }),
        runId,
        status: "completed",
      }), emit);
    }
    for (
      let attempt = 0;
      attempt < MAX_CONTEXT_COMPACTIONS_PER_RUN && context.compactionCandidates.length > 0;
      attempt += 1
    ) {
      signal.throwIfAborted();
      const checkpoint = this.database.getContextCheckpoint(conversationId);
      try {
        const lastCandidate = context.compactionCandidates.at(-1);
        if (lastCandidate === undefined) break;
        const resolved = await this.contextSummarizer.resolve({
          configuration,
          conversationId,
          forceCompaction,
          messages: context.compactionCandidates,
          previousSummary: checkpoint?.summary ?? null,
          signal,
        });
        const summary = resolved.summary;
        const coveredThroughSequence = this.threadLog === null
          ? resolved.coveredThroughSequence
          : this.database.resolveContextCheckpointSequence(
              conversationId,
              resolved.coveredThroughSequence,
            );
        const savedCheckpoint = this.threadLog !== null && this.eventProjector !== null
          ? (() => {
              const preparedCheckpoint = this.database.prepareContextCheckpoint(
                conversationId,
                coveredThroughSequence,
                summary,
              );
              this.appendWriteAheadThreadLog(conversationId, {
                payload: {
                  ...preparedCheckpoint,
                  coveredThroughContextSequence: resolved.coveredThroughSequence,
                  writeAhead: true,
                },
                type: "context_checkpoint",
              });
              return this.database.getContextCheckpoint(conversationId) ?? (() => {
                throw new Error("Context checkpoint projection could not be persisted.");
              })();
            })()
          : this.database.saveContextCheckpoint(
              conversationId,
              coveredThroughSequence,
              summary,
            );
        compactionPassCount += 1;
        compressedMessageCount += resolved.compressedMessageCount;
        if (this.threadLog === null || this.eventProjector === null) {
          this.appendShadowThreadLog(conversationId, {
            payload: {
              coveredThroughContextSequence: resolved.coveredThroughSequence,
              coveredThroughSequence,
              createdAt: savedCheckpoint.createdAt,
              summary,
              updatedAt: savedCheckpoint.updatedAt,
            },
            type: "context_checkpoint",
          });
        }
        context = this.buildContext(
          conversationId,
          workspace,
          permissionMode,
          contextWindowTokens,
          contextCompressionConfiguration,
          true,
          true,
        );
        // Once compression starts, leave headroom instead of stopping just below its trigger.
        if (!forceCompaction && context.usage.estimatedInputTokens + context.usage.outputReserveTokens
          <= context.usage.compressionThresholdTokens * 0.75) {
          context.compactionCandidates = [];
        }
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          if (activity !== null) {
            this.persistRuntimeActivity(conversationToolItemSchema.parse({
              ...activity,
              result: JSON.stringify({
                compactionPassCount,
                compressedMessageCount,
                durationMs: Math.max(0, Date.now() - Date.parse(activity.createdAt)),
                resumable: forceCompaction,
                trigger: forceCompaction ? "manual" : "automatic",
              }),
              status: "cancelled",
              }), emit);
          }
          throw error;
        }
        const agentError = toMainAgentError(error, {
          operation: "context.compaction",
          redactValues: [configuration.apiKey],
        });
        reportMainError(agentError, error, [configuration.apiKey]);
        compactionFailure = {
          code: agentError.code,
          message: agentError.message,
        };
        compactionFailed = true;
        break;
      }
    }
    if (activity !== null) {
      this.persistRuntimeActivity(conversationToolItemSchema.parse({
        ...activity,
        result: JSON.stringify({
          compactionPassCount,
          compressedMessageCount,
          durationMs: Math.max(0, Date.now() - Date.parse(activity.createdAt)),
          ...(compactionFailure === null ? {} : { error: compactionFailure }),
          trigger: forceCompaction ? "manual" : "automatic",
        }),
        status: compactionFailed ? "failed" : "completed",
      }), emit);
    }
    return context;
  }

  private persistRuntimeActivity(
    tool: ConversationToolItem,
    emit: RunEventEmitter,
  ): void {
    const generated = tool.name === "generate_images" && tool.result !== null ? imageGenerationResultSchema.safeParse(JSON.parse(tool.result)) : null;
    const event = {
      payload: { runId: tool.runId, tool, toolId: tool.id, ...(generated?.success ? { attachmentRefs: generated.data.value.images } : {}) },
      type: "runtime_activity_updated" as const,
    };
    if (this.threadLog !== null && this.eventProjector !== null) {
      this.appendWriteAheadThreadLog(tool.conversationId, {
        ...event,
        payload: { ...event.payload, writeAhead: true },
      });
    } else {
      this.database.upsertRuntimeActivity(tool);
      this.appendShadowThreadLog(tool.conversationId, event);
    }
    this.emit(emit, {
      conversationId: tool.conversationId,
      runId: tool.runId,
      tool,
      type: tool.status === "running" ? "tool.started" : "tool.completed",
    });
  }

  private async generateAndPersistTurnSummary(input: {
    agentInputs: readonly ConversationAgentMessageItem[];
    configuration: ModelConfiguration;
    conversationId: string;
    runId: string;
    signal: AbortSignal;
  }): Promise<void> {
    if (!this.generateTurnSummaries || this.stoppingRuns || input.signal.aborted) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([input.signal, controller.signal]);
    let resolveFinished = (): void => undefined;
    const finished = new Promise<void>(resolve => { resolveFinished = resolve; });
    this.turnSummaryJobs.set(input.runId, { conversationId: input.conversationId, controller, finished });
    try {
      const messages = this.database.listContextMessagesForRun(input.runId);
      const boundary = messages.at(-1);
      if (boundary === undefined) return;
      const summaryMessages = createTurnSummarySourceMessages(
        messages.map(message => message.attachmentIds.length === 0 ? message : {
          ...message,
          attachments: this.attachments?.imageSummaryReferences(input.conversationId, message.attachmentIds) ?? [],
        }),
        input.agentInputs,
      );
      const requiresModelSummary = shouldGenerateModelTurnSummary(summaryMessages);
      const summary = !requiresModelSummary
        ? createLocalTurnSummary(summaryMessages)
        : parseContextSummary(await this.contextSummarizer.compact({
            configuration: input.configuration,
            messages: summaryMessages,
            previousSummary: null,
            signal,
          }, 0));
      if (signal.aborted || this.stoppingRuns || !this.database.isConversationProjectable(input.conversationId)) return;
      const turnSummary = this.database.saveConversationTurnSummary({
        conversationId: input.conversationId,
        coveredThroughSequence: boundary.sequence,
        runId: input.runId,
        summary,
      });
      this.appendShadowThreadLog(input.conversationId, {
        payload: { turnSummary },
        type: "turn_summary_updated",
      });
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return;
      const agentError = toMainAgentError(error, {
        operation: "context.turn_summary",
        redactValues: [input.configuration.apiKey],
      });
      reportMainError(agentError, error, [input.configuration.apiKey]);
    } finally {
      this.turnSummaryJobs.delete(input.runId);
      resolveFinished();
    }
  }

  private assertAttachmentTurnFitsContext(
    input: SendConversationMessageInput,
    configuration: ModelConfiguration,
    contextCompressionConfiguration: ContextCompressionThreshold,
    permissionMode: ConversationPermissionMode,
    modelInputContent: string,
  ): void {
    if (this.attachments === null || (input.attachmentIds?.length ?? 0) === 0) return;

    const conversation = this.database.getConversation(input.conversationId);
    const workspace = this.resolveConversationWorkspace(conversation);
    const context = this.buildContext(
      input.conversationId,
      workspace,
      permissionMode,
      configuration.contextWindow ?? 0,
      contextCompressionConfiguration
    );
    const turnEstimate = estimateModelMessageTokens({
      attachments: this.attachments.toModelAttachments(
        input.conversationId,
        input.attachmentIds ?? [],
        false
      ),
      content: modelInputContent,
      toolCalls: []
    });
    const minimumRequiredTokens =
      context.usage.estimatedSystemTokens +
      context.usage.estimatedToolDefinitionTokens +
      context.usage.outputReserveTokens +
      turnEstimate.attachmentTokens +
      turnEstimate.contentTokens;

    if (minimumRequiredTokens > context.usage.compressionThresholdTokens) {
      throw new Error(
        `本次消息和附件预计至少需要 ${minimumRequiredTokens} Token，超过当前 ${context.usage.compressionThresholdTokens} Token 的上下文阈值。请减少附件，或调高模型上下文/压缩阈值后重试。`
      );
    }
  }

  private projectFileReferenceContent(
    conversationId: string,
    referencedProjectPaths: readonly string[],
  ): string {
    if (referencedProjectPaths.length === 0) return "";
    const conversation = this.database.getConversation(conversationId);
    if (this.resolveConversationWorkspace(conversation) === null) {
      throw new Error("Project files can only be referenced from a conversation with a workspace.");
    }
    return [
      "[Referenced project files]",
      "The following paths are relative to the current authorized root. Call read_file before using their contents:",
      ...referencedProjectPaths.map((filePath) => `- ${filePath}`),
    ].join("\n");
  }

  private resolveConversationWorkspace(conversation: {
    id: string;
    projectId: string | null;
    workspaceRootPath: string | null;
  }): RuntimeWorkspace | null {
    if (conversation.projectId !== null) {
      return {
        ...this.projects.getProject(conversation.projectId),
        kind: "project"
      };
    }
    if (conversation.workspaceRootPath === null) {
      if (!this.projects.hasDefaultConversationWorkspaceStorage()) return null;
      return {
        ...this.projects.registerDefaultConversationWorkspace(conversation.id),
        kind: "conversation",
      };
    }
    return {
      ...this.projects.getProject(conversation.id),
      kind: "conversation"
    };
  }

  private toolDefinitionsForConversation(conversationId: string): ModelToolDefinition[] {
    const conversation = this.database.getConversation(conversationId);
    const workspace = this.resolveConversationWorkspace(conversation);
    return this.toolHandlers.getDefinitions({
      conversationId,
      providerId: conversation.modelSelection?.providerId,
      projectId: workspace?.id,
    });
  }

  private advertisedToolDefinitionsForConversation(
    conversationId: string,
    projectId: string | undefined,
    includeCatalog = false,
  ): { advertised: readonly ModelToolDefinition[]; available: readonly ModelToolDefinition[]; catalogPrompt: string | null } {
    const conversation = this.database.getConversation(conversationId);
    const context = { conversationId, projectId, providerId: conversation.modelSelection?.providerId };
    const allDefinitions = this.toolHandlers.getDefinitions(context);
    if (!this.progressiveToolDisclosure) {
      return { advertised: allDefinitions, available: allDefinitions, catalogPrompt: null };
    }
    const role = this.toolRole(conversation);
    const selection = this.toolDisclosure.selectAdvertisedTools({
      allDefinitions,
      conversationId,
      pluginDescriptors: this.toolPluginIndex.listDeferredToolkits(role, context),
      role,
    });
    return {
      advertised: selection.advertised,
      available: allDefinitions,
      catalogPrompt: includeCatalog ? this.toolDisclosure.buildCatalogPrompt(selection) : null,
    };
  }

  private createToolDisclosureHandler(): ToolHandler<RuntimeToolContext> {
    const activateSchema = z.object({
      deactivate: z.array(z.string().trim().min(1).max(120)).max(8).optional()
        .describe("Optional deferred toolkit IDs to deactivate and release tool budget."),
      toolkits: z.array(z.string().trim().min(1).max(120)).max(8).default([])
        .describe("Deferred toolkit IDs to activate (e.g. desktop-control, office-documents, mcp:github)."),
    }).strict().superRefine((value, ctx) => {
      if (value.toolkits.length === 0 && (value.deactivate?.length ?? 0) === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Provide at least one item in toolkits or deactivate.",
          path: ["toolkits"],
        });
      }
    });
    const manualSchema = z.object({
      action: z.string().trim().min(1).max(80).optional()
        .describe("Optional specific action name for multi-action tools (e.g. act_element, open)."),
      toolName: z.string().trim().min(1).max(160)
        .describe("Exact tool name whose usage manual and parameter schema should be returned."),
    }).strict();
    const definitions: ModelToolDefinition[] = [
      {
        description: "Activate one or more deferred toolkits on demand (e.g. desktop-control, browser-automation, office-documents, mcp:<serverId>, plugin:<pluginId>) and optionally deactivate unneeded ones.",
        name: "activate_toolkit",
        parameters: modelToolParameters(activateSchema),
      },
      {
        description: "Read the concise manual, required/allowed fields, and JSON example for any authorized tool (including inactive deferred tools, MCP tools, and plugin tools).",
        name: "get_tool_manual",
        parameters: modelToolParameters(manualSchema),
      },
    ];
    return {
      getDefinitions: () => definitions,
      isAvailable: () => true,
      getExecutionPolicy: ({ toolName }) =>
        toolName === "get_tool_manual" ? { group: "read", kind: "parallel" } : { kind: "serial" },
      execute: ({ context, rawArguments, toolName }) =>
        this.executeToolDisclosure({ context, rawArguments, toolName }),
    };
  }

  private async executeToolDisclosure(input: {
    context: RuntimeToolContext;
    rawArguments: string;
    toolName: string;
  }): Promise<ToolExecution> {
    const { context, rawArguments, toolName } = input;
    const manualSchema = z.object({
      action: z.string().trim().min(1).max(80).optional(),
      toolName: z.string().trim().min(1).max(160),
    }).strict();
    try {
      context.signal.throwIfAborted();
      if (toolName === "get_tool_manual") {
        const args = parseValidatedToolArguments(manualSchema, rawArguments, getToolValidationOptions("get_tool_manual"));
        const { advertised, available } = this.advertisedToolDefinitionsForConversation(
          context.conversationId, context.projectId,
        );
        const native = advertised.some(tool => tool.name === args.toolName);
        // Keep the full native field notes available on demand. The two adapter tools
        // only expose their actual provider-facing schema.
        const definitions = native && (args.toolName === "activate_toolkit" || args.toolName === "call_tool")
          ? advertised : available;
        const definition = definitions.find(tool => tool.name === args.toolName);
        const manual = definition === undefined ? null : buildToolManual(args.toolName, args.action, definitions);
        if (manual === null) {
          const suggestion = suggestClosestKey(args.toolName, available.map((def) => def.name));
          return {
            content: JSON.stringify({
              ok: false,
              error: {
                code: "ARTIFACT_NOT_FOUND",
                message: `未找到工具 "${args.toolName}" 的手册或定义。${suggestion !== null ? `最接近的工具名：${suggestion}` : ""}`,
              },
              ...(suggestion === null ? {} : { guidance: { suggestedTools: [suggestion] } }),
            }),
            isError: true,
            kind: "completed",
          };
        }
        return {
          content: JSON.stringify({ ok: true, value: {
            action: args.action ?? null, manual, toolName: args.toolName,
            ...(!native && args.action === undefined ? { parameters: definition?.parameters } : {}),
          } }),
          isError: false,
          kind: "completed",
        };
      }

      const args = parseValidatedToolArguments(activationInput, rawArguments, getToolValidationOptions("activate_toolkit"));
      if (args.compareOnly) {
        const tools = this.advertisedToolDefinitionsForConversation(context.conversationId, context.projectId);
        const candidates = compareDeferredTools(args.toolkits, tools);
        return { content: JSON.stringify({ ok: true, value: { candidates } }), isError: false, kind: "completed" };
      }
      const conversation = this.database.getConversation(context.conversationId);
      const role = this.toolRole(conversation);
      const availabilityContext = { conversationId: context.conversationId, projectId: context.projectId, providerId: context.providerId };
      if (args.toolkits.length > 0) {
        await this.toolPluginIndex.activatePluginToolkits({
          context: availabilityContext,
          permissionMode: context.permissionMode,
          signal: context.signal,
          toolkitIds: args.toolkits,
        });
      }
      const allDefinitions = this.toolHandlers.getDefinitions(availabilityContext);
      const pluginDescriptors = this.toolPluginIndex.listDeferredToolkits(role, availabilityContext);
      const deactivated = args.deactivate === undefined
        ? []
        : this.toolDisclosure.deactivateToolkits(context.conversationId, args.deactivate);
      const result = this.toolDisclosure.activateToolkits({
        allDefinitions, conversationId: context.conversationId,
        pluginDescriptors, role, toolkitIds: args.toolkits,
      });

      if (result.unknown.length > 0 && result.activated.length === 0 && result.alreadyActive.length === 0 && deactivated.length === 0) {
        const selection = this.toolDisclosure.selectAdvertisedTools({
          allDefinitions,
          conversationId: context.conversationId,
          pluginDescriptors,
          role,
        });
        const availableIds = [...selection.activeToolkits, ...selection.inactiveToolkits].map((kit) => kit.toolkitId);
        return {
          content: JSON.stringify({
            ok: false,
            error: {
              code: "ARTIFACT_NOT_FOUND",
              message: `未找到能力包：${result.unknown.join(", ")}。当前可用 toolkitId：${availableIds.join(", ") || "无"}`,
            },
            guidance: { availableToolkits: availableIds },
          }),
          isError: true,
          kind: "completed",
        };
      }

      const activatedSkills: string[] = [];
      const activatedSkillRefs: SkillSnapshotRef[] = [];
      if (this.skillRuntime !== null && result.linkedSkillIds.length > 0) {
        const activeRefs = this.activeSkillRefsByRun.get(context.runId) ?? new Map<string, SkillSnapshotRef>();
        const catalog = this.skillRuntime.getCatalog(this.skillRuntimeContext(conversation, context.projectId, [...activeRefs.keys()]));
        for (const skillKey of result.linkedSkillIds) {
          const entry = catalog.find((item) => item.id === skillKey || item.name.toLowerCase() === skillKey.toLowerCase());
          if (entry === undefined || activeRefs.has(entry.id)) continue;
          const loaded = this.skillRuntime.execute({
            arguments: JSON.stringify({ skillId: entry.id }),
            context: this.skillRuntimeContext(conversation, context.projectId, [...activeRefs.keys()]),
            toolName: "load_skill",
          });
          if (loaded.snapshot !== undefined) {
            activeRefs.set(loaded.snapshot.id, loaded.snapshot);
            this.activeSkillRefsByRun.set(context.runId, activeRefs);
            activatedSkills.push(entry.name);
            activatedSkillRefs.push(loaded.snapshot);
          }
        }
      }

      const activatedTools = summarizeActivatedToolkitTools(
        allDefinitions,
        pluginDescriptors,
        args.toolkits.filter(query => !result.unknown.includes(query)),
      );
      return {
        activatedSkillRefs,
        content: JSON.stringify({
          ok: true,
          value: {
            ...result,
            activatedSkills,
            activatedTools,
            deactivated,
            instruction: "用 call_tool({tool: 工具名, arguments: 参数对象}) 执行。已有 parameters 时直接使用，否则可按具体工具名加载。",
          },
        }),
        isError: false,
        kind: "completed",
      };
    } catch (error) {
      if (context.signal.aborted || isAbortError(error)) throw error;
      return {
        content: toolErrorContent(error, `tool:${toolName}`),
        isError: true,
        kind: "completed",
      };
    }
  }

  private applyValidationFailureGuard(
    input: RuntimeToolCallInput,
    execution: ToolExecutionResult,
  ): ToolExecutionResult {
    const runFailures = this.consecutiveValidationFailuresByRun.get(input.runId) ?? new Map<string, number>();
    this.consecutiveValidationFailuresByRun.set(input.runId, runFailures);
    if (!execution.isError) {
      runFailures.delete(input.toolCall.name);
      return execution;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(execution.content);
    } catch {
      runFailures.delete(input.toolCall.name);
      return execution;
    }
    if (!isRecord(parsed)) {
      runFailures.delete(input.toolCall.name);
      return execution;
    }
    const agentErrorCode = isRecord(parsed.agentError) ? parsed.agentError.code : undefined;
    const legacyErrorCode = isRecord(parsed.error) ? parsed.error.code : undefined;
    if (agentErrorCode !== "VALIDATION_FAILED" && legacyErrorCode !== "VALIDATION_FAILED") {
      runFailures.delete(input.toolCall.name);
      return execution;
    }

    const nextCount = (runFailures.get(input.toolCall.name) ?? 0) + 1;
    runFailures.set(input.toolCall.name, nextCount);
    if (nextCount < 2) return execution;

    let parsedAction: string | undefined;
    try {
      const rawObj = parseResilientJsonObject(input.toolCall.arguments);
      if (typeof rawObj.action === "string") parsedAction = rawObj.action;
    } catch {
      parsedAction = undefined;
    }
    const manual = buildToolManual(
      input.toolCall.name,
      parsedAction,
      this.toolDefinitionsForConversation(input.conversationId),
    );
    const guidance = isRecord(parsed.guidance) ? { ...parsed.guidance } : {};
    if (manual !== null && guidance.manual === undefined) {
      guidance.manual = manual;
    }
    const updated: Record<string, unknown> = {
      ...parsed,
      ...(Object.keys(guidance).length === 0 ? {} : { guidance }),
    };
    if (nextCount >= 3) {
      const breakerMessage = "该工具已连续 3 次参数校验失败，触发防死循环熔断。请停止重复传参，改用其他方式或向用户确认。";
      updated.recovery = {
        ...(isRecord(parsed.recovery) ? parsed.recovery : {}),
        instruction: breakerMessage,
        retryable: false,
        suggestedAction: breakerMessage,
      };
    }
    return {
      ...execution,
      content: JSON.stringify(updated),
    };
  }

  public listUserQuestions(conversationId: string): UserQuestion[] { this.database.getConversation(conversationId); return this.userQuestions.list(conversationId); }
  public answerUserQuestion(input: AnswerUserQuestionInput, emit: RunEventEmitter): UserQuestion { return this.userQuestions.answer(input, emit); }
  public markUserQuestionViewed(id: string, emit: RunEventEmitter): UserQuestion { return this.userQuestions.markViewed(id, emit); }
  public listConversationTerminals(conversationId: string): ConversationTerminal[] {
    const owners = this.commandOwners(conversationId);
    return this.workspaceTerminalTool?.listConversationTerminals(owners) ?? [];
  }
  public redactTerminalSessionOutput(sessionId: string, data: string): string {
    return this.workspaceTerminalTool?.redactSessionOutput(sessionId, data) ?? data;
  }
  public readArchivedTerminalOutput(input: TerminalSessionOutputInput): Promise<TerminalSessionOutput | undefined> {
    return this.workspaceTerminalTool?.readArchivedSessionOutput(input) ?? Promise.resolve(undefined);
  }
  public recordTerminalSessionData(sessionId: string, data: string): void {
    this.workspaceTerminalTool?.recordSessionData(sessionId, data);
  }
  public archiveTerminalSessionOnClose(sessionId: string): void {
    this.workspaceTerminalTool?.archiveSessionOnClose(sessionId);
  }
  public archiveTerminalSessionOnExit(sessionId: string): void {
    this.workspaceTerminalTool?.archiveSessionOnExit(sessionId);
  }
  public registerConversationTerminal(input: RegisterConversationTerminalInput): ConversationTerminal {
    const conversation = this.database.getConversation(input.conversationId);
    if (this.workspaceTerminalTool === null) throw new Error("交互终端服务不可用。");
    const expectedProjectId = this.resolveConversationWorkspace(conversation)?.id ?? conversation.projectId ?? conversation.id;
    const projectId = input.projectId ?? expectedProjectId;
    if (projectId !== expectedProjectId) {
      throw new Error("终端会话与当前对话所属工作区不匹配。");
    }
    return this.workspaceTerminalTool.registerConversationTerminal({
      ...input,
      projectId,
    });
  }
  public stopConversationTerminal(conversationId: string, terminalId: string): void {
    const owners = this.commandOwners(conversationId);
    if (this.workspaceTerminalTool === null) throw new Error("交互终端服务不可用。");
    this.workspaceTerminalTool.stopConversationTerminal(owners, terminalId);
  }
  public listBackgroundCommands(conversationId: string): BackgroundCommand[] { return this.tools.listConversationCommands(this.commandOwners(conversationId)); }
  public readBackgroundCommand(input: ReadBackgroundCommandInput): BackgroundCommandOutput {
    return this.tools.readConversationCommand(input.commandId, this.commandOwners(input.conversationId), input.maxChars);
  }
  public stopBackgroundCommand(conversationId: string, commandId: string): Promise<BackgroundCommand> { return this.tools.stopConversationCommand(commandId, this.commandOwners(conversationId)); }
  private commandOwners(conversationId: string): string[] {
    this.database.getConversation(conversationId);
    return this.database.listConversationTreeIds(conversationId);
  }

  private groupDispatching = false;
  private readonly waitingCoordinationCleanup = new Set<string>();
  private readonly groupContextSequences = new Map<string, number>();

  public getTeamChatCoordinationConversation(input: { teamInstanceId: string; agentId?: string | undefined }, skipMessageId?: string): ConversationSummary {
    const instance = this.database.getTeamInstance(input.teamInstanceId);
    if (instance.isArchived) throw new Error("团队已归档，无法开始协调对话。");
    const directory = this.agentDirectory?.getConfiguration();
    const previous = this.database.collaboration.coordinator(instance.id);
    const agentId = input.agentId ?? previous?.agentId ?? directory?.agents.find(agent => agent.isDefault && agent.enabled)?.id;
    const owner = directory?.agents.find(agent => agent.id === agentId && agent.enabled);
    if (owner === undefined) throw new Error("群聊归属 Agent 不可用，请重新选择 Agent。");
    const lifecycle = this.conversationLifecycle ?? (this.threadLog !== null && this.eventProjector !== null
      ? new ConversationLifecycleService(this.database, this.threadLog, this.eventProjector) : this.database);
    const binding: ConversationAgentBinding = { id: owner.id, name: owner.name, role: owner.role, isDefault: owner.isDefault,
      avatarIcon: owner.avatar.kind === "icon" ? owner.avatar.icon : null,
      instructions: [owner.instructions, directory?.teams.find(team => team.id === instance.teamId)?.instructions]
        .filter(Boolean).join("\n\n本群团队协作规则（成员职责仅用于分流，不改变你只负责协调的身份）：\n").slice(0, 20_000) };
    const existingId = this.database.collaboration.coordinatorConversation(instance.id);
    const conversation = existingId !== null && this.database.hasConversation(existingId) ? this.database.getConversation(existingId)
      : lifecycle.createConversation(instance.projectId, { agent: binding, ...(previous?.modelSelection == null ? {} : { modelSelection: previous.modelSelection }) });
    this.database.collaboration.bindCoordinatorConversation(instance.id, owner.id, conversation.id);
    lifecycle.bindConversationAgent(conversation.id, binding);
    const title = `${owner.name} · 后台协调`;
    if (conversation.title !== title) lifecycle.renameConversation(conversation.id, title);
    this.syncGroupContext(conversation.id, instance.id, owner.id, skipMessageId);
    return this.database.getConversation(conversation.id);
  }

  private syncGroupContext(conversationId: string, teamInstanceId: string, ownerAgentId: string, skipMessageId?: string): void {
    if (this.threadLog === null) return;
    let sequence = this.groupContextSequences.get(conversationId) ?? 0;
    for (;;) {
      const page = this.database.collaboration.readMessages({ teamInstanceId, afterSequence: sequence, limit: 50 });
      if (page.messages.length === 0) break;
      for (const message of page.messages) {
        if (message.id === skipMessageId) { this.groupContextSequences.set(conversationId, sequence); return; }
        // A routed user's real Run already wrote this input to the same JSONL.
        if (message.coordinator?.conversationId !== conversationId || (message.coordinator.userMessageId === undefined && (message.coordinator.pendingMessageId === undefined || message.coordinator.status !== "pending"))) {
          const self = message.senderConversationId !== null && this.database.hasConversation(message.senderConversationId)
            && this.database.getConversation(message.senderConversationId).agentId === ownerAgentId;
          const content = message.senderConversationId === null || self ? message.content : `${message.senderName}：\n${message.content}`;
          const item = { id: message.id, conversationId, runId: null, kind: "message", role: self ? "assistant" : "user",
            content, attachments: [], modelId: null, createdAt: message.createdAt, status: "completed",
            groupSource: { teamInstanceId, messageId: message.id, senderConversationId: message.senderConversationId, senderName: message.senderName } };
          this.appendShadowThreadLog(conversationId, { type: "group_message", payload: { groupMessageId: message.id,
            teamInstanceId, groupSequence: message.sequence, message: item, senderConversationId: message.senderConversationId, senderName: message.senderName,
            ...(message.fileReferences === undefined ? {} : { fileReferences: message.fileReferences }) } }, "groupMessageId");
        }
        sequence = message.sequence;
      }
      this.groupContextSequences.set(conversationId, sequence);
      if (page.messages.length < 50) break;
    }
  }

  /** Routing is an ordinary Agent Run; its complete tool/stream history belongs to its own JSONL conversation. */
  private coordinateTeamChat(message: TeamChatMessage, emit: RunEventEmitter): void {
    if (this.stoppingRuns || message.coordinator == null || message.coordinator.status === "completed" || message.coordinator.status === "cancelled") return;
    message = this.database.collaboration.beginCoordination(message.id);
    try {
      const conversation = this.getTeamChatCoordinationConversation({ teamInstanceId: message.teamInstanceId, agentId: message.coordinator!.agentId }, message.id);
      if (message.coordinator?.runId === conversation.activeRunId && conversation.activeRunId !== null) return;
      if (message.coordinator?.pendingMessageId !== undefined && this.database.listPendingMessages(conversation.id).some(pending => pending.id === message.coordinator?.pendingMessageId)) return;
      const active = this.runCoordinator.getActiveForConversation(conversation.id);
      if (conversation.activeRunId === null && active !== undefined) {
        if (!this.waitingCoordinationCleanup.has(message.id)) {
          this.waitingCoordinationCleanup.add(message.id);
          const id = message.id;
          void active.finished.then(() => {
            this.waitingCoordinationCleanup.delete(id);
            const current = this.database.collaboration.message(id);
            if (current.coordinator?.status === "pending" && !this.database.isConversationExecutionPaused(conversation.id)) this.coordinateTeamChat(current, emit);
          }).catch(error => reportMainError(toMainAgentError(error, { operation: "team_chat.coordinate.cleanup" }), error));
        }
        return;
      }
      const selection = message.coordinator?.modelSelection;
      const submitted = this.sendMessage({ conversationId: conversation.id, agent: this.database.getConversationAgentBinding(conversation.id)!, content: message.content, deliveryMode: "queue",
        permissionMode: conversation.permissionMode ?? DEFAULT_PERMISSION_MODE,
        ...(selection == null ? {} : { providerId: selection.providerId, modelId: selection.modelId, ...(selection.reasoning === null ? {} : { reasoning: selection.reasoning }) }) }, emit,
      { titleOverride: conversation.title, beforeRunScheduled: accepted => this.database.collaboration.attachCoordinationRun(message.id,
        { conversationId: conversation.id, runId: accepted.runId, userMessageId: accepted.userMessage.id }) });
      if (submitted.kind === "pending") this.database.collaboration.attachCoordinationRun(message.id, { conversationId: conversation.id, pendingMessageId: submitted.pendingMessage.id });
    } catch (error) {
      this.database.collaboration.finishCoordination(message.id, [], formatAgentError(toMainAgentError(error, { operation: "team_chat.coordinate" })));
    }
    this.emit(emit, { type: "collaboration.changed", conversationId: this.database.getTeamInstance(message.teamInstanceId).rootConversationId!, teamInstanceId: message.teamInstanceId });
  }

  private collaborationContext(conversationId: string, runId?: string): ModelMessage | null {
    return buildCollaborationContext({
      agentDirectory: this.agentDirectory,
      agentInputsForSummaryByRun: this.agentInputsForSummaryByRun,
      database: this.database,
      isTeamWorkItemEnabledForConversation: (id) => this.isTeamWorkItemEnabledForConversation(id),
      teamDispatchContext: (conversation) => this.teamDispatchContext(conversation),
      teamWorkItemAvailable: (id, projectId) => this.teamWorkItemTool.isAvailable(id, projectId),
    }, conversationId, runId);
  }

  private resolveWorkItemModelOverride(
    context: RuntimeToolContext,
    override: DelegationModelOverride,
  ): ConversationModelSelection {
    return resolveWorkItemModelOverride({
      credentials: this.credentials,
      database: this.database,
    }, context, override);
  }

  private applyDelegatedModelOverride(input: {
    context: RuntimeToolContext;
    override: DelegationModelOverride;
    targetConversationIds: readonly string[];
  }): void {
    applyDelegatedModelOverride({
      conversationLifecycle: this.conversationLifecycle,
      credentials: this.credentials,
      database: this.database,
      emit: (emit, event) => this.emit(emit, event),
    }, input);
  }

  public postTeamChat(input: PostTeamChatInput, emit: RunEventEmitter, senderId: string | null = null, runId: string | null = null): TeamChatMessage {
    if (senderId === null && this.agentDirectory !== null) {
      const directory = this.agentDirectory.getConfiguration();
      const instance = this.database.getTeamInstance(input.teamInstanceId);
      const previous = this.database.collaboration.coordinator(input.teamInstanceId);
      const sourceId = instance.sourceConversationId;
      const sourceAgentId = sourceId === null ? null : this.database.getConversation(sourceId).agentId;
      const inheritedSelection = previous?.modelSelection
        ?? (instance.rootConversationId === null
          ? null
          : resolveInheritedConversationModelSelection(this.database, instance.rootConversationId))
        ?? (sourceId === null
          ? null
          : resolveInheritedConversationModelSelection(this.database, sourceId));
      const coordinator = input.coordinator ?? previous ?? { agentId: sourceAgentId ?? directory.agents.find(agent => agent.isDefault && agent.enabled)?.id ?? "default-agent", modelSelection: inheritedSelection };
      if (!directory.agents.some(agent => agent.id === coordinator.agentId && agent.enabled)) throw new Error("群聊归属 Agent 不可用。");
      input = { ...input, coordinator: { agentId: coordinator.agentId, modelSelection: coordinator.modelSelection ?? inheritedSelection } };
    }
    const causes = runId === null ? [] : this.database.collaboration.runMessages(runId);
    const cause = input.replyToId ?? (causes.length === 1 ? causes[0]?.id ?? null : null);
    if (senderId !== null && input.intent === "request" && causes.length > 1 && cause === null) throw new Error("Specify replyToId when handling multiple group requests.");
    const existingRequest = this.database.collaboration.hasGroupRequest(input.teamInstanceId, input.requestId);
    const message = this.database.collaboration.postMessage(input, senderId, runId, cause);
    if (senderId === null && !existingRequest) this.unpauseTeamChatMembers(input.teamInstanceId);
    if (message.coordinator?.status === "pending" || message.coordinator?.status === "failed") this.coordinateTeamChat(message, emit);
    if (senderId === null && message.coordinator != null && this.agentDirectory !== null) this.getTeamChatCoordinationConversation({ teamInstanceId: message.teamInstanceId, agentId: message.coordinator.agentId });
    for (const conversation of this.database.collaboration.coordinatorConversations(message.teamInstanceId)) {
      this.syncGroupContext(conversation.id, message.teamInstanceId, conversation.agentId!);
      this.emit(emit, { type: "collaboration.changed", conversationId: conversation.id, teamInstanceId: message.teamInstanceId });
    }
    this.dispatchTeamChat(emit, senderId === null ? new Set(message.deliveries.map(delivery => delivery.id)) : new Set());
    const root = this.database.getTeamInstance(message.teamInstanceId).rootConversationId;
    if (root !== null) this.emit(emit, { type: "collaboration.changed", conversationId: root, teamInstanceId: message.teamInstanceId });
    return this.database.collaboration.message(message.id);
  }

  public resumeTeamChatDelivery(id: string, emit: RunEventEmitter): void {
    if (!this.database.collaboration.hasDelivery(id)) {
      const message = this.database.collaboration.message(id);
      if (message.coordinator?.status !== "failed" && message.coordinator?.status !== "pending" && message.coordinator?.status !== "paused") throw new Error("这条消息不需要继续协调。");
      this.unpauseTeamChatMembers(message.teamInstanceId);
      this.coordinateTeamChat(message, emit); return;
    }
    this.database.collaboration.resumeDelivery(id);
    this.dispatchTeamChat(emit, new Set([id]));
  }

  private unpauseTeamChatMembers(teamInstanceId: string): void {
    const members = this.database.collaboration.executionMembers(teamInstanceId);
    if (members.length > 0 && members.every(member => this.database.isConversationExecutionPaused(member.id))) {
      for (const member of [...members, ...this.database.collaboration.coordinatorConversations(teamInstanceId)]) this.setExecutionPaused(member.id, false);
    }
  }
  public async pauseTeamChat(teamInstanceId: string, emit: RunEventEmitter): Promise<void> {
    const instance = this.database.getTeamInstance(teamInstanceId);
    const members = this.database.collaboration.executionMembers(teamInstanceId);
    // Fence every member before aborting; cancellation receipts must not wake another member.
    for (const member of members) this.setExecutionPaused(member.id, true);
    for (const id of this.database.collaboration.pendingCoordinations(teamInstanceId)) this.database.collaboration.pauseCoordination(id);
    const conversations = [...members, ...this.database.collaboration.coordinatorConversations(teamInstanceId)];
    const running = conversations.flatMap(conversation => { const active = this.runCoordinator.getActiveForConversation(conversation.id); return active === undefined ? [] : [active.finished]; });
    for (const conversation of conversations) this.setExecutionPaused(conversation.id, true);
    for (const conversation of conversations) void this.cancelConversation(conversation.id);
    if (instance.rootConversationId !== null) this.emit(emit, { type: "collaboration.changed", conversationId: instance.rootConversationId, teamInstanceId });
    await Promise.all(running);
  }

  private deliverTeamChatReceipts(emit: RunEventEmitter, runId?: string, recovered = false): void {
    for (const delivery of this.database.collaboration.receiptsToRecover(runId)) {
      const senderId = delivery.message.senderConversationId;
      if (senderId === null || delivery.runId === null || !this.database.hasConversation(senderId) || !this.database.hasConversation(delivery.conversationId)) {
        this.database.collaboration.receiptRecorded(delivery.id); continue;
      }
      if (delivery.status !== "completed" && delivery.status !== "failed" && delivery.status !== "cancelled") continue;
      this.eventProjector?.ensureConversationHistoryProjected(senderId);
      const existing = this.database.getTimelineItem(senderId, delivery.id) !== null;
      if (!existing) {
        const publicMessageIds = this.database.collaboration.publicMessagesForRun(delivery.runId);
        const userRequest = groupUserRequest(this.database, delivery.message);
        const message = this.database.sendAgentMessage({ id: delivery.id, autoWake: !recovered && delivery.status !== "cancelled",
          senderConversationId: delivery.conversationId, targetConversationId: senderId,
          runId: delivery.runId, taskId: delivery.id, messageType: "agent_result", executionStatus: delivery.status,
          content: "[Team group request receipt | reference data]\n" + JSON.stringify({
            roomId: delivery.message.teamInstanceId, originalMessageId: delivery.message.id,
            userRequestMessageId: userRequest?.id ?? null,
            status: delivery.status, error: delivery.error, taskContextId: delivery.message.taskContextId,
            publicMessageIds,
            instruction: delivery.status === "cancelled" ? "该委派已取消，仅记录状态；不要据此恢复旧工作或重新委派。"
              : "成员已结束本次运行，status 不表示工作或验收通过。这是通知，不附公开回复正文或私有日志。先核对 userRequestMessageId 指向的本次用户要求，必要时用 read_team_messages 读取；再按 publicMessageIds 读取尚未读过的公开结果。用户明确要求由你汇总、验收或交付时，成员回答只完成子任务，你仍须公开完成自己那一部分；再补齐尚未公开的必要结果、剩余验收、文件交付或不同贡献的有用整合；没有剩余要求时直接结束。未公开结果按需读取成员对话，不广播私有工具日志。不要等待已返回的同一回执、重做已完成项或恢复无关旧任务。",
          }),
        });
        this.agentCommunicationTool.notifyMessage(message);
        this.handleAgentMessageSent(message, emit);
      }
      this.database.collaboration.receiptRecorded(delivery.id);
    }
  }

  private dispatchTeamChat(emit: RunEventEmitter, explicit = new Set<string>()): void {
    if (this.groupDispatching || this.stoppingRuns) return;
    this.groupDispatching = true;
    try {
      for (const delivery of this.database.collaboration.pendingDeliveries()) {
        if (!this.database.hasConversation(delivery.conversationId)) { this.database.collaboration.cancelDelivery(delivery.id); continue; }
        const target = this.database.getConversation(delivery.conversationId);
        const instance = this.database.getTeamInstance(delivery.message.teamInstanceId);
        if (instance.isArchived || target.isArchived) { this.database.collaboration.cancelDelivery(delivery.id); continue; }
        if (this.database.isConversationExecutionPaused(target.id) && !explicit.has(delivery.id)) continue;
        // A persisted terminal state can precede asynchronous checkpoint cleanup.
        // Preserve an explicit resume, then wait until the old executor releases the conversation.
        if (target.activeRunId === null && this.runCoordinator.getActiveForConversation(target.id) !== undefined) {
          if (explicit.has(delivery.id)) this.setExecutionPaused(target.id, false);
          continue;
        }
        const activeTasks = target.activeRunId === null ? [] : this.database.collaboration.runTasks(target.activeRunId);
        const sameTask = delivery.message.taskContextId !== null && activeTasks.some(task => task.id === delivery.message.taskContextId);
        if (target.activeRunId !== null && !sameTask) continue;
        const inputPrefix = "[Team group input; notification only. Read the identified message with read_team_messages(messageId=\"current\") before answering. If reading fails, correct the reference before answering; do not guess from older discussion. Use post_team_message to speak publicly; your private final answer is not automatically posted.]\n";
        const inputSource = {
          contextNote: "仅通知有一条群消息需要你处理，不附带群历史、摘要或消息正文。先用 read_team_messages(messageId=\"current\") 读取当前消息，无须抄写 UUID；多条委派合入同一运行时使用通知中准确的 messageId。读取失败须先更正，不凭历史猜答。需要背景时再按未读游标有界读取，不重复读取已在本人上下文中的内容，不轮询。历史来源是参考资料，当前消息优先；工具返回 self／member／user 标识本人、具名同事与用户。",
          deliveryId: delivery.id, roomId: instance.id,
          sender: delivery.message.senderConversationId === null ? "user" : delivery.message.senderName,
          senderConversationId: delivery.message.senderConversationId,
          replyToId: delivery.message.replyToId,
          ...(delivery.message.fileReferences === undefined ? {} : { fileReferences: delivery.message.fileReferences }),
          taskContextId: delivery.message.taskContextId, messageId: delivery.message.id, sequence: delivery.message.sequence,
          content: "群里有一条消息需要你处理，请先读取对应原消息，再按需查看未读讨论。",
        };
        const content = inputPrefix + JSON.stringify({ ...inputSource, recipientConversationIds: delivery.message.recipientConversationIds });
        // An interrupted SQL acknowledgement must reuse the already durable member input.
        const previous = this.database.listTimeline(target.id).find(item => {
          if (item.kind !== "message" || item.role !== "user" || !item.content.startsWith("[Team group input;")) return false;
          try {
            const source = z.object({ deliveryId: z.string(), messageId: z.string() }).parse(JSON.parse(item.content.slice(item.content.indexOf("\n") + 1)));
            return source.deliveryId === delivery.id && source.messageId === delivery.message.id;
          } catch { return false; }
        });
        if (previous !== undefined && previous.kind === "message" && previous.runId !== null) {
          this.database.collaboration.consumeDelivery(delivery.id, previous.runId, previous.id); continue;
        }
        try {
          const workItem = this.database.getRunningTeamWorkItemByExecutionTreeConversation(target.id);
          const userRequest = groupUserRequest(this.database, delivery.message);
          const leadSelection = instance.rootConversationId === null || !this.database.hasConversation(instance.rootConversationId)
            ? null
            : this.database.getConversation(instance.rootConversationId).modelSelection;
          const selection = target.modelSelection
            ?? workItem?.modelSelection
            ?? userRequest?.coordinator?.modelSelection
            ?? leadSelection;
          const submission = this.sendMessage({
            conversationId: target.id, content, deliveryMode: sameTask ? "steer" : "queue",
            permissionMode: workItem?.permissionMode ?? target.permissionMode ?? DEFAULT_PERMISSION_MODE,
            ...(selection === null ? {} : { providerId: selection.providerId, modelId: selection.modelId,
              ...(selection.reasoning === null ? {} : { reasoning: selection.reasoning }) }),
          }, emit, { allowManagedTeamWorkItemExecution: true, titleOverride: target.title,
            beforeRunScheduled: accepted => {
              this.database.collaboration.consumeDelivery(delivery.id, accepted.runId, accepted.userMessage.id);
              this.agentMessageDepthByRun.set(accepted.runId, delivery.message.depth);
              if (delivery.message.taskContextId !== null) {
                this.database.collaboration.bindTask(accepted.runId, delivery.message.taskContextId, target.id);
                this.database.collaboration.linkTask({ id: delivery.message.taskContextId, source: { kind: "conversation", containerId: target.id,
                  messageId: accepted.userMessage.id, runId: accepted.runId, purpose: "request" } });
              }
            },
          });
          if (submission.kind === "pending") this.database.collaboration.deliver(delivery.id, submission.pendingMessage.id);
        } catch (error) {
          this.database.collaboration.consumeDelivery(delivery.id, delivery.id);
          this.database.collaboration.finishRun(delivery.id, "failed", error instanceof Error ? error.message : "Group delivery failed.");
        }
      }
    } finally { this.groupDispatching = false; }
  }

  private emit(emit: RunEventEmitter, event: ConversationRunEvent): void {
    if (event.type === "collaboration.changed" && event.teamInstanceId === undefined) {
      const instance = this.database.getTeamInstanceForConversation(event.conversationId);
      if (instance !== null) event = { ...event, teamInstanceId: instance.id };
    }
    if (event.type === "run.finished" && event.status === "cancelled") this.userQuestions.cancelForConversation(event.conversationId, emit);
    let validated: ConversationRunEvent;
    try {
      validated = conversationRunEventSchema.parse(event);
    } catch (error) {
      throw new Error(`运行事件 ${event.type} 数据校验失败。`, { cause: error });
    }
    if (validated.type === "tool.completed") {
      // Keep ambiguous evidence in the timeline. Only auto-link a unique goal.
      const goals = this.database.collaboration.runTasks(validated.runId);
      if (goals.length === 1) this.database.collaboration.linkTask({ id: goals[0]!.id, source: {
        kind: "conversation", containerId: validated.conversationId, messageId: validated.tool.id, runId: validated.runId, purpose: "verification",
      } });
    }
    if (validated.type === "run.finished") {
      this.activeTeamCollaborationInstanceByConversation.delete(validated.conversationId);
      const coordination = this.database.collaboration.coordinationForRun(validated.runId);
      if (coordination?.coordinator?.status === "pending") {
        this.database.collaboration.finishCoordination(coordination.id, [], validated.error ?? (validated.status === "completed" ? "协调 Agent 尚未选择回答成员，可继续协调。" : "协调已停止，可继续。"));
      }
      if (coordination !== null) emit({ type: "collaboration.changed", conversationId: validated.conversationId, teamInstanceId: coordination.teamInstanceId });
      this.database.collaboration.finishRun(validated.runId, validated.status, validated.error);
      this.deliverTeamChatReceipts(emit, validated.runId, this.stoppingRuns);
      const runTasks = this.database.collaboration.runTasks(validated.runId);
      if (runTasks.length > 0) {
        const messageId = this.database.getLatestRunAssistantMessageId(validated.conversationId, validated.runId);
        if (messageId !== null) for (const task of runTasks) {
          this.database.collaboration.linkTask({ id: task.id, source: { kind: "conversation", containerId: validated.conversationId,
            messageId, runId: validated.runId, purpose: "result" } });
        }
      }
      if (validated.status === "cancelled" && !this.stoppingRuns) this.database.collaboration.cancelPending(validated.conversationId);
      setTimeout(() => { if (this.database.isOpen()) this.dispatchTeamChat(emit); }, 0);
    }
    emit(validated);
  }
}

function estimateModelMessageTokens(
  message: Pick<ModelMessage, "attachments" | "content" | "toolCalls">
): { attachmentTokens: number; contentTokens: number; toolCallTokens: number } {
  return {
    attachmentTokens: message.attachments.reduce(
      (total, attachment) => total + attachment.contextTokens,
      0
    ),
    contentTokens:
      estimateContextTokens(message.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS,
    toolCallTokens: message.toolCalls.reduce(
      (total, call) =>
        total +
        estimateContextTokens(call.name) +
        estimateContextTokens(call.arguments) +
        CONTEXT_MESSAGE_OVERHEAD_TOKENS,
      0
    )
  };
}

export { resolveTurnMaxOutputTokens } from "./runtime/output-and-context-helpers.js";
export { createTurnSummarySourceMessages } from "./runtime-turn-summary.js";
export { shouldGenerateModelTurnSummary } from "./runtime-turn-summary.js";
export type { ContextCompactionInput, ContextCompactor } from "./runtime-context-compactor.js";
