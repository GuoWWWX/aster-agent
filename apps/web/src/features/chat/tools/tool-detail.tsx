import { isRecord, type ConversationToolItem } from "@agent/protocol";
import type { ReactElement } from "react";
import { useToolRendererExtension } from "@/shared/extensions/index.js";
import type { AgentClient } from "@agent/client";
import { MediaPreviewScope } from "../../../components/media/media-preview-request.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { attachmentPreviewImage, BrowserScreenshotResult } from "./browser-screenshot-result.js";
import { GeneratedImagesResult } from "./generated-images-result.js";
import { ImagePreviewStrip } from "../composer/image-preview-strip.js";
import { ProjectImageResult } from "./project-image-result.js";
import {
  AgentConversationListResult,
  AgentConversationReadResult,
  AgentMessageToolResult,
  SubagentToolResult,
} from "./collaboration-tool-result.js";
import {
  parseAgentConversationListResult,
  parseAgentConversationReadResult,
  parseAgentMessageToolResult,
  parseSubagentToolResult,
} from "./collaboration-tool-result-model.js";
import { PersistentTerminalResult } from "./persistent-terminal-result.js";
import { CommandLifecycleResult, CommandTerminal } from "./command-tool-result.js";
import { parseCommandLifecycleResult } from "./command-tool-result-model.js";
import { FileChangeResult } from "./file-change-result.js";
import { toolActivityLabel } from "./tool-activity-presentation.js";
import { StructuredToolResult, ToolResultNotice } from "./tool-result-content.js";
import { parseToolError, parseToolPayload } from "./tool-result-payload.js";
import {
  ProjectOperationResult,
  ProjectInfoResult,
  DirectoryListingResult,
  FileReadResult,
  AttachmentReadResult,
  AttachmentViewResult,
  SearchTextResult,
  WebSearchResult,
  FindFilesResult,
} from "./workspace-tool-result.js";
import {
  parseBrowserScreenshot,
  parseProjectOperationResult,
  parseProjectInfoResult,
  parseDirectoryListingResult,
  parseAttachmentReadResult,
  parseAttachmentViewResult,
  parseSearchTextResult,
  parseViewedImageItems,
  parseWebSearchResult,
  parseFindFilesResult,
} from "./workspace-tool-result-model.js";

export function ToolDetail({
  agentClient,
  item,
  teamManaged,
  onOpenSubagent,
  onOpenProjectFile,
}: {
  agentClient: AgentClient;
  item: ConversationToolItem;
  teamManaged: boolean;
  onOpenSubagent: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
}): ReactElement {
  const locale = useUiLanguage();
  const extensionRenderer = useToolRendererExtension(item.name);
  if (extensionRenderer !== null) {
    return (
      <div className="ml-5 min-w-0 py-[5px]" data-extension-tool-renderer={extensionRenderer.id}>
        {extensionRenderer.render({
          ...(onOpenProjectFile === undefined ? {} : { onOpenProjectFile }),
          rawArguments: item.arguments,
          rawResult: item.result,
          status: item.status,
          toolName: item.name,
        })}
      </div>
    );
  }
  if (item.name === "generate_images") return <div className="ml-5 min-w-0 py-[5px]">
    <GeneratedImagesResult agentClient={agentClient} item={item} placement="tool" />
  </div>;
  if (item.name === "load_skill") return <StructuredToolResult summary={toolActivityLabel(item, false, locale)}>
    {item.status === "failed" ? <ToolResultNotice result={item.result} status={item.status} /> : <p className="m-0">{item.status === "completed" ? (locale === "en-US" ? "Skill instructions loaded for this turn." : "技能使用说明已载入本轮对话。") : (locale === "en-US" ? "Loading skill instructions." : "正在读取技能使用说明。")}</p>}
  </StructuredToolResult>;
  const screenshot = ["browser_control", "computer_use", "present_html", "annotate_image", "office_preview_pages"].includes(item.name) && item.result !== null ? parseBrowserScreenshot(item.result) : null;
  if (screenshot !== null) {
    const galleryImages = screenshot.images.map(image => attachmentPreviewImage(agentClient, image));
    return (
      <MediaPreviewScope gallery={{ images: galleryImages }}>
        <ImagePreviewStrip>
          {screenshot.images.map((image, i) => <BrowserScreenshotResult key={image.id} agentClient={agentClient}
            image={image} preview={galleryImages[i]} />)}
        </ImagePreviewStrip>
      </MediaPreviewScope>
    );
  }
  if (item.name === "request_user_input") {
    const questions: unknown = parseToolPayload(item.arguments)?.questions;
    const prompts: unknown[] = Array.isArray(questions) ? questions : [];
    return <div className="ml-5 flex min-w-0 flex-col gap-[5px] py-[5px] text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">
      {prompts.map((question, index) =>
        typeof question === "object" && question !== null && "question" in question && typeof question.question === "string"
          ? <p key={index} className="m-0 break-words">{question.question}</p> : null)}
      {item.status === "failed" ? <ToolResultNotice result={item.result} status={item.status} /> : null}
    </div>;
  }
  if (item.name === "terminal_control") return <PersistentTerminalResult agentClient={agentClient} item={item} />;
  if (item.name === "run_command") {
    return (
      <CommandTerminal
        writeClipboardText={(text) => agentClient.writeClipboardText(text)}
        argumentsPayload={item.arguments}
        createdAt={item.createdAt}
        resultPayload={item.result}
        status={item.status}
        toolId={item.id}
        onStopCommand={(commandId) => agentClient.stopBackgroundCommand({ conversationId: item.conversationId, commandId })}
      />
    );
  }

  if (item.name === "wait_for_commands" || item.name === "stop_command") {
    return (
      <CommandLifecycleResult
        writeClipboardText={(text) => agentClient.writeClipboardText(text)}
        mode={item.name === "wait_for_commands" ? "wait" : "stop"}
        payload={item.result}
        status={item.status}
        onStopCommand={(commandId) => agentClient.stopBackgroundCommand({ conversationId: item.conversationId, commandId })}
      />
    );
  }

  if (item.name === "list_project_operations" || item.name === "wait_for_project_operation") {
    return (
      <ProjectOperationResult
        mode={item.name === "list_project_operations" ? "list" : "wait"}
        payload={item.result}
        status={item.status}
      />
    );
  }

  if (item.name === "get_project_info") {
    return <ProjectInfoResult payload={item.result} status={item.status} />;
  }

  if (item.name === "list_directory") {
    return <DirectoryListingResult payload={item.result} status={item.status} />;
  }

  if (item.name === "read_file") {
    return <FileReadResult argumentsPayload={item.arguments} payload={item.result} status={item.status} />;
  }

  if (item.name === "read_external_file") {
    return <FileReadResult argumentsPayload={item.arguments} payload={item.result} status={item.status} />;
  }

  if (item.name === "read_attachment") {
    return <AttachmentReadResult payload={item.result} status={item.status} />;
  }

  if (item.name === "view_attachments") {
    return (
      <AttachmentViewResult
        agentClient={agentClient}
        payload={item.result}
        status={item.status}
      />
    );
  }

  if (item.name === "view_image" && item.status === "completed" && item.result !== null) {
    return <ProjectImageResult agentClient={agentClient} payload={item.result} />;
  }

  if (item.name === "search_text") {
    return <SearchTextResult payload={item.result} status={item.status} />;
  }

  if (item.name === "web_search") {
    return <WebSearchResult payload={item.result} status={item.status} />;
  }

  if (item.name === "find_files") {
    return <FindFilesResult payload={item.result} status={item.status} />;
  }

  if (item.name === "list_agent_conversations") {
    return <AgentConversationListResult payload={item.result} status={item.status} />;
  }

  if (item.name === "read_agent_conversation") {
    return <AgentConversationReadResult item={item} payload={item.result} status={item.status} />;
  }

  if (item.name === "send_agent_message" || item.name === "wait_for_agent_message") {
    return (
      <AgentMessageToolResult
        item={item}
        mode={item.name === "send_agent_message" ? "sent" : "received"}
        payload={item.result}
        status={item.status}
      />
    );
  }

  if (
    item.name === "spawn_subagent"
    || item.name === "list_subagents"
    || item.name === "wait_for_subagents"
  ) {
    return (
      <SubagentToolResult
        onOpenSubagent={onOpenSubagent}
        payload={item.result}
        status={item.status}
        teamManaged={teamManaged}
      />
    );
  }

  if (
    item.name === "write_file" ||
    item.name === "replace_in_file" ||
    item.name === "apply_patch" ||
    item.name === "delete_file"
  ) {
    return (
      <FileChangeResult
        diff={item.diff}
        onOpenProjectFile={onOpenProjectFile}
        result={item.result}
        toolName={item.name}
      />
    );
  }

  return <ToolResultNotice result={item.result} status={item.status} />;
}

export function toolHasDisplayableDetails(item: ConversationToolItem): boolean {
  if (item.deferredPayload === "detail") return true;
  if (item.name === "run_command" || item.name === "generate_images" || item.name === "load_skill") return true;
  if (item.name === "terminal_control" && item.result !== null) return true;
  if (item.status === "failed" || item.status === "awaiting_approval" || item.diff !== null
    || (item.result !== null && parseToolError(item.result) !== null)) return true;
  // File reads display their requested path and line range even before a result arrives.
  if (item.name === "read_file" || item.name === "read_external_file") return true;
  if (item.name === "request_user_input") {
    const questions = parseToolPayload(item.arguments)?.questions;
    return Array.isArray(questions) && questions.some((question: unknown) => isRecord(question)
      && typeof question.question === "string" && question.question.trim().length > 0);
  }
  const payload = item.result;
  if (payload === null) return false;
  switch (item.name) {
    case "wait_for_commands": return parseCommandLifecycleResult(payload, "wait") !== null;
    case "stop_command": return parseCommandLifecycleResult(payload, "stop") !== null;
    case "list_project_operations": return parseProjectOperationResult(payload, "list") !== null;
    case "wait_for_project_operation": return parseProjectOperationResult(payload, "wait") !== null;
    case "get_project_info": return parseProjectInfoResult(payload) !== null;
    case "list_directory": return parseDirectoryListingResult(payload) !== null;
    case "read_attachment": return parseAttachmentReadResult(payload) !== null;
    case "view_attachments": return parseViewedImageItems(payload) !== null || parseAttachmentViewResult(payload) !== null;
    case "view_image": return item.status === "completed";
    case "search_text": return parseSearchTextResult(payload) !== null;
    case "web_search": return parseWebSearchResult(payload) !== null;
    case "find_files": return parseFindFilesResult(payload) !== null;
    case "list_agent_conversations": return parseAgentConversationListResult(payload) !== null;
    case "read_agent_conversation": return parseAgentConversationReadResult(payload) !== null;
    case "send_agent_message":
    case "wait_for_agent_message": return parseAgentMessageToolResult(payload) !== null;
    case "spawn_subagent":
    case "list_subagents":
    case "wait_for_subagents": return parseSubagentToolResult(payload) !== null;
    case "computer_use":
    case "present_html":
    case "browser_control":
    case "annotate_image":
    case "office_preview_pages": return parseBrowserScreenshot(payload) !== null;
    default: return false;
  }
}

const viewedImages = new WeakMap<ConversationToolItem, { result: string; expanded: boolean }>();

export function toolDefaultsExpanded(item: ConversationToolItem): boolean {
  if (item.status !== "completed" || item.result === null) return false;
  if (item.name === "view_attachments") {
    const cached = viewedImages.get(item);
    if (cached?.result === item.result) return cached.expanded;
    const expanded = parseViewedImageItems(item.result) !== null
      || parseAttachmentViewResult(item.result)?.some(file => file.kind === "image") === true;
    viewedImages.set(item, { result: item.result, expanded });
    return expanded;
  }
  if (item.name === "view_image") return true;
  if (item.name === "annotate_image" || item.name === "office_preview_pages") {
    return (parseBrowserScreenshot(item.result)?.images.length ?? 0) > 0;
  }
  return false;
}
