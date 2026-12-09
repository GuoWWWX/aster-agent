import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";

import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "./agent-database.js";
import { ConversationAttachmentStore } from "./conversation-attachment-store.js";
import {
  ConversationDeletionService,
  type ConversationDeletionFileStore,
} from "./conversation-deletion-service.js";
import { ThreadLog } from "./thread-log.js";
import { ToolOutputStore } from "./tool-output-store.js";

const databases: AgentDatabase[] = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { force: true, recursive: true })
  ));
});

async function createFixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "agent-deletion-"));
  temporaryDirectories.push(directory);
  const databasePath = path.join(directory, "agent.sqlite");
  const managedRoot = path.join(directory, "conversations");
  const projectRoot = path.join(directory, "project");
  await mkdir(projectRoot, { recursive: true });
  const database = new AgentDatabase(databasePath);
  databases.push(database);
  const projects = new ProjectRegistry(database);
  const project = await projects.registerDirectory(projectRoot);
  const attachments = new ConversationAttachmentStore(database, projects, managedRoot);
  const threadLog = new ThreadLog(path.join(directory, "conversations"));
  return {
    attachments,
    database,
    databasePath,
    managedRoot,
    project,
    projectRoot,
    projects,
    threadLog,
  };
}

async function importTextAttachment(
  fixture: Awaited<ReturnType<typeof createFixture>>,
  conversationId: string,
  name = "notes.txt",
): Promise<string> {
  const sourcePath = path.join(fixture.projectRoot, name);
  await writeFile(sourcePath, "deletion fixture", "utf8");
  const [attachment] = await fixture.attachments.importFiles(conversationId, [sourcePath]);
  if (attachment === undefined) throw new Error("Attachment fixture was not imported.");
  return fixture.database.getConversationAttachment(conversationId, attachment.id).storedPath;
}

describe("ConversationDeletionService", () => {
  it("rejects deleting a bound team member before touching its history or membership", async () => {
    const fixture = await createFixture();
    fixture.database.syncTeamDirectory(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    const lead = fixture.database.createConversation(fixture.project.id, { teamId: "default-team", threadKind: "team_lead" });
    const member = fixture.database.createConversation(fixture.project.id, {
      agent: { id: "qa-engineer", name: "测试工程师", role: "验收", instructions: "执行验收", isDefault: false },
      parentConversationId: lead.id, teamId: "default-team", threadKind: "agent",
    });
    fixture.database.bindTeamMemberConversation({ agentId: "qa-engineer", conversationId: member.id, teamExecutionConversationId: lead.id });
    fixture.threadLog.append(member.id, { type: "conversation_created", payload: { conversation: member } });
    const service = new ConversationDeletionService(fixture.database, fixture.attachments, fixture.projects, null, fixture.threadLog);

    await expect(service.requestDeletion(member.id)).rejects.toThrow("Team member conversations are retained");
    expect(() => service.requestUndoableDeletion(member.id)).toThrow("Team member conversations are retained");
    expect(fixture.database.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(fixture.database.listTeamMemberConversations(lead.id).map(item => item.id)).toEqual([member.id]);
    expect(fixture.threadLog.read(member.id)?.events).toHaveLength(1);
  });

  it("retains deleted conversations and attachments for undo only in the owning process", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    const service = new ConversationDeletionService(fixture.database, fixture.attachments, fixture.projects, null, fixture.threadLog);
    service.requestUndoableDeletion(conversation.id);
    expect(fixture.database.listConversations().some((item) => item.id === conversation.id)).toBe(false);
    await service.resumeIncompleteTasks();
    await expect(access(storedPath)).resolves.toBeUndefined();
    service.restoreDeletedConversation(conversation.id);
    expect(fixture.database.getConversation(conversation.id).id).toBe(conversation.id);
    await expect(access(storedPath)).resolves.toBeUndefined();
    service.requestUndoableDeletion(conversation.id);
    const restarted = new ConversationDeletionService(fixture.database, fixture.attachments, fixture.projects, null, fixture.threadLog);
    expect(() => restarted.restoreDeletedConversation(conversation.id)).toThrow();
    await restarted.resumeIncompleteTasks();
    await expect(access(storedPath)).rejects.toThrow();
  });
  it("hides a conversation before removing its files and database tree", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
    );

    await expect(service.requestDeletion(conversation.id)).resolves.toBe("completed");

    expect(fixture.database.listConversations()).toEqual([]);
    expect(fixture.database.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(() => fixture.database.getConversation(conversation.id)).toThrow("not found");
    await expect(access(storedPath)).rejects.toThrow();
  });

  it("removes Run checkpoint threads before completing the deletion task", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const run = fixture.database.createRunWithUserMessage(
      conversation.id,
      "保留审计事实",
      "test-model",
    );
    fixture.database.finishRun(run.runId, "completed", null);
    const deletedThreads: string[][] = [];
    const checkpoints = {
      deleteThreads(threadIds: readonly string[]): Promise<void> {
        deletedThreads.push([...threadIds]);
        return Promise.resolve();
      },
    };
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
      checkpoints,
    );

    await expect(service.requestDeletion(conversation.id)).resolves.toBe("completed");
    expect(deletedThreads).toEqual([[run.runId]]);
  });

  it("removes temporary side-conversation ThreadLogs when the tab is closed", async () => {
    const fixture = await createFixture();
    const parent = fixture.database.createConversation(fixture.project.id);
    const sideConversation = fixture.database.forkConversation(parent.id, "side");
    fixture.threadLog.append(parent.id, {
      payload: { conversation: parent },
      type: "conversation_created",
    });
    fixture.threadLog.append(sideConversation.id, {
      payload: { conversation: sideConversation },
      type: "conversation_created",
    });
    expect(fixture.threadLog.readContext(sideConversation.id)).not.toBeNull();
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
      null,
      fixture.threadLog,
    );

    await expect(service.requestDeletion(sideConversation.id)).resolves.toBe("completed");

    expect(fixture.threadLog.hasConversation(parent.id)).toBe(true);
    expect(fixture.threadLog.hasConversation(sideConversation.id)).toBe(false);
    expect(fixture.threadLog.readContext(sideConversation.id)).toBeNull();
  });

  it("keeps checkpoint cleanup retryable when the saver is temporarily unavailable", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    let attempts = 0;
    const checkpoints = {
      deleteThreads(): Promise<void> {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error("checkpoint database is locked"))
          : Promise.resolve();
      },
    };
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
      checkpoints,
    );

    await expect(service.requestDeletion(conversation.id)).resolves.toBe("pending");
    expect(fixture.database.listIncompleteConversationDeletionTasks()[0]?.lastError)
      .toContain("checkpoint database is locked");
    await expect(service.resumeIncompleteTasks()).resolves.toBeUndefined();
    expect(fixture.database.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(attempts).toBe(2);
  });

  it("retains a shared snapshot until its final conversation reference is deleted", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    const attachmentId = fixture.database.listDraftConversationAttachments(conversation.id)[0]?.id;
    if (attachmentId === undefined) throw new Error("Attachment fixture is unavailable.");
    const run = fixture.database.createRunWithUserMessage(
      conversation.id,
      "使用附件",
      "test-model",
      [attachmentId],
    );
    const assistantMessageId = "00000000-0000-4000-8000-000000000099";
    fixture.database.appendAssistantTurn({
      content: "附件已处理",
      conversationId: conversation.id,
      messageId: assistantMessageId,
      modelId: "test-model",
      runId: run.runId,
      toolCalls: [],
    });
    fixture.database.finishRun(run.runId, "completed", null);
    const fork = fixture.database.forkConversation(
      conversation.id,
      "sibling",
      assistantMessageId,
    );
    fixture.threadLog.append(conversation.id, {
      payload: { conversation },
      type: "conversation_created",
    });
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
      null,
      fixture.threadLog,
    );

    await service.requestDeletion(conversation.id);
    await expect(access(storedPath)).resolves.toBeUndefined();
    await service.requestDeletion(fork.id);
    await expect(access(storedPath)).rejects.toThrow();
  });

  it("persists a retryable task when file deletion fails and resumes it after restart", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    const failingFiles: ConversationDeletionFileStore = {
      deleteUnreferencedConversationFiles: () => Promise.reject(
        Object.assign(new Error("attachment is locked"), { code: "EACCES" }),
      ),
    };
    const service = new ConversationDeletionService(
      fixture.database,
      failingFiles,
      fixture.projects,
    );

    await expect(service.requestDeletion(conversation.id)).resolves.toBe("pending");
    expect(fixture.database.listConversations()).toEqual([]);
    const [failedTask] = fixture.database.listIncompleteConversationDeletionTasks();
    expect(failedTask?.conversationIds).toEqual([conversation.id]);
    expect(failedTask?.lastError).toContain("attachment is locked");
    expect(failedTask?.retryCount).toBe(1);
    expect(failedTask?.status).toBe("failed");
    fixture.database.close();
    databases.splice(databases.indexOf(fixture.database), 1);

    const reopenedDatabase = new AgentDatabase(fixture.databasePath);
    databases.push(reopenedDatabase);
    const reopenedProjects = new ProjectRegistry(reopenedDatabase);
    const reopenedAttachments = new ConversationAttachmentStore(
      reopenedDatabase,
      reopenedProjects,
      fixture.managedRoot,
    );
    const resumed = new ConversationDeletionService(
      reopenedDatabase,
      reopenedAttachments,
      reopenedProjects,
    );

    await resumed.resumeIncompleteTasks();

    expect(reopenedDatabase.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(() => reopenedDatabase.getConversation(conversation.id)).toThrow("not found");
    await expect(access(storedPath)).rejects.toThrow();
  });

  it("finishes after restart when files were deleted before the database transaction", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    const task = fixture.database.createConversationDeletionTask(conversation.id);
    expect(fixture.database.beginConversationDeletionTask(task.id)?.status).toBe("running");
    await fixture.attachments.deleteUnreferencedConversationFiles(
      task.conversationIds,
      task.filePaths,
    );
    await expect(access(storedPath)).rejects.toThrow();
    fixture.database.close();
    databases.splice(databases.indexOf(fixture.database), 1);

    const reopenedDatabase = new AgentDatabase(fixture.databasePath);
    databases.push(reopenedDatabase);
    const reopenedProjects = new ProjectRegistry(reopenedDatabase);
    const reopenedAttachments = new ConversationAttachmentStore(
      reopenedDatabase,
      reopenedProjects,
      fixture.managedRoot,
    );
    const resumed = new ConversationDeletionService(
      reopenedDatabase,
      reopenedAttachments,
      reopenedProjects,
    );

    await resumed.resumeIncompleteTasks();
    await resumed.resumeIncompleteTasks();

    expect(reopenedDatabase.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(() => reopenedDatabase.getConversation(conversation.id)).toThrow("not found");
  });

  it("resumes after restart when the task was persisted before file deletion", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    const storedPath = await importTextAttachment(fixture, conversation.id);
    fixture.database.createConversationDeletionTask(conversation.id);
    fixture.database.close();
    databases.splice(databases.indexOf(fixture.database), 1);

    const reopenedDatabase = new AgentDatabase(fixture.databasePath);
    databases.push(reopenedDatabase);
    const reopenedProjects = new ProjectRegistry(reopenedDatabase);
    const reopenedAttachments = new ConversationAttachmentStore(
      reopenedDatabase,
      reopenedProjects,
      fixture.managedRoot,
    );
    const resumed = new ConversationDeletionService(
      reopenedDatabase,
      reopenedAttachments,
      reopenedProjects,
    );

    await resumed.resumeIncompleteTasks();

    expect(reopenedDatabase.listIncompleteConversationDeletionTasks()).toEqual([]);
    expect(() => reopenedDatabase.getConversation(conversation.id)).toThrow("not found");
    await expect(access(storedPath)).rejects.toThrow();
  });

  it("routes retention cleanup through the same recoverable deletion workflow", async () => {
    const fixture = await createFixture();
    const expired = fixture.database.createConversation(fixture.project.id);
    const expiredChild = fixture.database.forkConversation(expired.id);
    fixture.database.setConversationArchived(expired.id, true);
    const cutoff = new Date(Date.now() + 5).toISOString();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const retained = fixture.database.createConversation(fixture.project.id);
    fixture.database.setConversationArchived(retained.id, true);
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
    );

    await service.deleteExpiredArchivedConversations(cutoff);

    expect(() => fixture.database.getConversation(expired.id)).toThrow("not found");
    expect(() => fixture.database.getConversation(expiredChild.id)).toThrow("not found");
    expect(fixture.database.getConversation(retained.id).isArchived).toBe(true);
  });

  it("cleans up spilled tool outputs before removing the conversation directory", async () => {
    const fixture = await createFixture();
    const conversation = fixture.database.createConversation(fixture.project.id);
    fixture.threadLog.append(conversation.id, {
      payload: { conversation },
      type: "conversation_created",
    });
    const toolOutputs = new ToolOutputStore(fixture.managedRoot);
    const meta = toolOutputs.saveText({ conversationId: conversation.id, content: "spilled log", key: "cmd-1" });
    const events: string[] = [];
    const trackedToolOutputs = {
      async deleteConversations(ids: readonly string[]) {
        events.push("toolOutputs");
        await toolOutputs.deleteConversations(ids);
      },
    };
    const trackedThreadLogs = {
      async deleteConversations(ids: readonly string[]) {
        events.push("threadLogs");
        await fixture.threadLog.deleteConversations(ids);
      },
    };
    const service = new ConversationDeletionService(
      fixture.database,
      fixture.attachments,
      fixture.projects,
      null,
      trackedThreadLogs,
      trackedToolOutputs,
    );

    await expect(service.requestDeletion(conversation.id)).resolves.toBe("completed");
    expect(events).toEqual(["toolOutputs", "threadLogs"]);
    await expect(access(meta.filePath)).rejects.toThrow();
    await expect(access(path.join(fixture.managedRoot, conversation.id))).rejects.toThrow();
  });
});
