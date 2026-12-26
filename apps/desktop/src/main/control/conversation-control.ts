import {
  backgroundCommandSchema, backgroundCommandOutputSchema, userQuestionSchema,
  conversationListResponseSchema, conversationMessageSubmissionSchema,
  conversationSummarySchema, conversationTimelinePageSchema, projectListResponseSchema, modelRuntimeStatusSchema, computerUseStatusSchema,
  teamChatMessageSchema, teamChatPageSchema, teamChatMemberSchema,
  type ConversationRunEvent, type LocalControlCommand,
} from "@agent/protocol";
import { z } from "zod";
import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { ApplicationSettingsStore } from "../settings/application-settings-store.js";
import type { AgentDatabase } from "../storage/agent-database.js";
import type { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import type { EventProjector } from "../storage/event-projector.js";
import type { TeamWorkItemRuntime } from "../teams/team-work-item-runtime.js";
import type { ModelCredentialStore } from "../model/model-credential-store.js";
import type { ComputerControlPort } from "../computer-use/windows-computer-controller.js";

/** Local clients use the same lifecycle, permissions and execution core as IPC. */
export class ConversationControl {
  public constructor(
    private readonly database: Pick<AgentDatabase, "listProjects" | "listConversationHierarchy" | "getConversation" | "isTeamWorkItemExecutionTreeConversation" | "collaboration">,
    private readonly lifecycle: Pick<ConversationLifecycleService, "createConversation" | "setConversationPermissionMode" | "setConversationModelSelection" | "renameConversation" | "setConversationArchived" | "runAwaitableCommand">,
    private readonly runtime: Pick<AgentRuntime, "sendMessage" | "cancelConversation" | "listUserQuestions" | "answerUserQuestion" | "approveToolChange" | "listBackgroundCommands" | "readBackgroundCommand" | "stopBackgroundCommand" | "postTeamChat" | "pauseTeamChat">,
    private readonly projector: Pick<EventProjector, "prepareTimeline" | "listTimelinePage">,
    private readonly settings: Pick<ApplicationSettingsStore, "getConfiguration">,
    private readonly teams: Pick<TeamWorkItemRuntime, "sendExecutionGuidance">,
    private readonly emit: (event: ConversationRunEvent) => void,
    private readonly models: Pick<ModelCredentialStore, "saveConfiguration" | "resolveSelection" | "getStatus">,
    private readonly computer: Pick<ComputerControlPort, "getStatus" | "readStatus" | "start" | "stop"> | null = null,
  ) {}

  public async execute(command: LocalControlCommand): Promise<unknown> {
    switch (command.command) {
      case "computer_control.status":
      case "computer_control.start":
      case "computer_control.stop": {
        const computer = this.computer;
        if (computer === null) throw Object.assign(new Error("当前应用没有电脑控制服务。"), { code: "CAPABILITY_UNAVAILABLE" });
        if (command.command === "computer_control.start") return computerUseStatusSchema.parse(await computer.start());
        if (command.command === "computer_control.stop") computer.stop();
        return computerUseStatusSchema.parse(await (computer.readStatus?.() ?? computer.getStatus()));
      }
      case "projects.list": return projectListResponseSchema.parse(this.database.listProjects());
      case "conversations.list": return conversationListResponseSchema.parse(this.database.listConversationHierarchy());
      case "models.configure": return modelRuntimeStatusSchema.parse(this.models.saveConfiguration(command.input));
      case "team_chat.post": return teamChatMessageSchema.parse(this.runtime.postTeamChat(command.input, this.emit));
      case "team_chat.read": return teamChatPageSchema.parse(this.database.collaboration.readMessages(command.input));
      case "team_chat.pause": await this.runtime.pauseTeamChat(command.input.teamInstanceId, this.emit); return null;
      case "team_chat.members": return z.array(teamChatMemberSchema).parse(this.database.collaboration.members(command.input.teamInstanceId));
      case "conversations.rename": {
        const conversation = conversationSummarySchema.parse(await this.lifecycle.runAwaitableCommand([command.input.conversationId],
          () => this.lifecycle.renameConversation(command.input.conversationId, command.input.title)));
        this.emit({ type: "conversation.updated", conversation });
        return conversation;
      }
      case "conversations.archive": {
        const conversation = conversationSummarySchema.parse(this.lifecycle.setConversationArchived(command.input.conversationId, command.input.archived));
        this.emit({ type: "conversation.updated", conversation });
        return conversation;
      }
      case "models.status": return modelRuntimeStatusSchema.parse(this.models.getStatus());
      case "user_questions.list": return z.array(userQuestionSchema).parse(this.runtime.listUserQuestions(command.input.conversationId));
      case "user_questions.answer": return userQuestionSchema.parse(this.runtime.answerUserQuestion(command.input, this.emit));
      case "approvals.resolve":
        this.runtime.approveToolChange(command.input);
        return { resolved: true };
      case "background_commands.list": return z.array(backgroundCommandSchema).parse(this.runtime.listBackgroundCommands(command.input.conversationId));
      case "background_commands.read": return backgroundCommandOutputSchema.parse(this.runtime.readBackgroundCommand(command.input));
      case "background_commands.stop": return backgroundCommandSchema.parse(await this.runtime.stopBackgroundCommand(command.input.conversationId, command.input.commandId));
      case "conversations.set_permission": {
        const conversation = conversationSummarySchema.parse(this.lifecycle.setConversationPermissionMode(
          command.input.conversationId, command.input.permissionMode, command.input.coordinationMode,
        ));
        this.emit({ type: "conversation.updated", conversation });
        return conversation;
      }
      case "conversations.open": {
        const conversation = conversationSummarySchema.parse(this.database.getConversation(command.input.conversationId));
        if (conversation.isArchived || this.database.isTeamWorkItemExecutionTreeConversation(conversation.id)) {
          throw new Error("Only active ordinary conversations can be opened through local control.");
        }
        this.emit({ type: "conversation.open_requested", conversation });
        return { requested: true };
      }
      case "conversations.create": {
        const configuration = this.settings.getConfiguration();
        const profile = configuration.agentDirectory.agents.find((agent) =>
          command.input.agentId === undefined ? agent.isDefault : agent.id === command.input.agentId);
        if (profile === undefined || !profile.enabled) throw new Error("Configured Agent is unavailable.");
        const selection = command.input.modelSelection === undefined ? undefined : this.models.resolveSelection(command.input.modelSelection);
        const conversation = this.lifecycle.createConversation(command.input.projectId ?? null, { agent: {
          id: profile.id, name: profile.name, role: profile.role, instructions: profile.instructions,
          isDefault: profile.isDefault, avatarIcon: profile.avatar.kind === "icon" ? profile.avatar.icon : null,
        } });
        this.lifecycle.setConversationPermissionMode(conversation.id, configuration.general.defaultPermissionMode);
        if (selection !== undefined) this.lifecycle.setConversationModelSelection(conversation.id, selection);
        const summary = conversationSummarySchema.parse(this.database.getConversation(conversation.id));
        this.emit({ type: "conversation.updated", conversation: summary });
        return summary;
      }
      case "conversations.read":
        await this.projector.prepareTimeline(command.input.conversationId);
        return conversationTimelinePageSchema.parse(this.projector.listTimelinePage(command.input));
      case "messages.send":
        return await this.lifecycle.runAwaitableCommand([command.input.conversationId], () => {
          const conversation = this.database.getConversation(command.input.conversationId);
          const selection = conversation.modelSelection;
          const input = { ...command.input,
            permissionMode: conversation.permissionMode ?? this.settings.getConfiguration().general.defaultPermissionMode,
            deliveryMode: command.input.deliveryMode ?? this.settings.getConfiguration().general.defaultMessageDeliveryMode,
            ...(selection === null ? {} : { providerId: selection.providerId, modelId: selection.modelId,
              ...(selection.reasoning === null ? {} : { reasoning: selection.reasoning }) }),
          };
          return conversationMessageSubmissionSchema.parse(
            this.database.isTeamWorkItemExecutionTreeConversation(conversation.id)
              ? this.teams.sendExecutionGuidance(input, this.emit)
              : this.runtime.sendMessage(input, this.emit),
          );
        });
      case "runs.cancel": {
        const { finished } = await this.lifecycle.runAwaitableCommand([command.input.conversationId],
          () => ({ finished: this.runtime.cancelConversation(command.input.conversationId) }));
        await finished;
        return { cancelled: true };
      }
    }
  }
}
