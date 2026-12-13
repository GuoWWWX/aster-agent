import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { AgentDatabase } from "./agent-database.js";
import { ConversationLifecycleService } from "./conversation-lifecycle-service.js";
import { EventProjector } from "./event-projector.js";
import { ThreadLog } from "./thread-log.js";
import { ThreadLogLegacyImporter } from "./thread-log-legacy-importer.js";

const roots: string[] = [];
const opened = new Set<AgentDatabase>();
afterEach(async () => {
  for (const db of opened) if (db.isOpen()) db.close();
  opened.clear();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function start(dir: string) {
  const db = new AgentDatabase(path.join(dir, "fixture.sqlite"));
  opened.add(db);
  if (!db.isJsonlConversationStorageFinalized()) {
    db.activateVolatileConversationProjection();
    db.finalizeJsonlConversationStorage();
  }
  db.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  const log = new ThreadLog(path.join(dir, "conversations"));
  const projector = new EventProjector(db, log);
  projector.projectAllConversationLogs({ releaseHistory: true });
  return { db, log, projector, service: new ConversationLifecycleService(db, log, projector) };
}

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "aster-project-team-"));
  roots.push(dir);
  const app = start(dir);
  const { db, service, log, projector } = app;
  const a = randomUUID(), b = randomUUID(), teamId = "default-team";
  for (const id of [a, b]) db.saveProject({
    id, isPinned: false, name: id, rootPath: path.join(dir, id), showTeamsInNavigator: true,
  });
  const source = service.createConversation(a);
  const side = db.forkConversation(source.id, "side");
  new ThreadLogLegacyImporter(db, log, projector).importConversationIfMissing(side.id);
  const shared = db.createTeamInstance({ teamId, scope: "project", projectId: a });
  const team = db.createTeamInstance({ teamId, scope: "conversation", projectId: a, sourceConversationId: source.id });
  const lead = service.createConversation(a, { teamId, threadKind: "team_lead", parentConversationId: source.id });
  db.setTeamInstanceRoot(team.id, lead.id);
  db.bindTeamExecutionConversation({
    teamId, teamInstanceId: team.id, conversationId: lead.id, projectId: a, sourceConversationId: source.id,
  });
  const member = service.createConversation(a, { teamId, threadKind: "agent", parentConversationId: lead.id });
  const coordinator = service.createConversation(a);
  db.collaboration.bindCoordinatorConversation(team.id, "assistant", coordinator.id);
  const todo = db.collaboration.updateTask({ conversationId: source.id, title: "verify", goal: "test",
    status: "running", requestId: randomUUID() });
  const selection = { modelId: "fixture", providerId: randomUUID(), reasoning: null };
  const submit = (projectId: string) => db.createTeamWorkItem({
    executionScope: "conversation", sourceConversationId: source.id, teamId, teamInstanceId: team.id, projectId,
    modelSelection: selection, permissionMode: "ask_before_changes", priority: "normal", acceptanceCriteria: [],
    title: "review", requirement: "check",
  }, selection);
  const check = (current: AgentDatabase, expected: string) => {
    for (const id of [source.id, side.id, lead.id, member.id, coordinator.id]) expect(current.getConversation(id).projectId).toBe(expected);
    expect(current.getTeamInstance(shared.id).projectId).toBe(a);
    expect(current.getTeamInstance(team.id).projectId).toBe(expected);
    expect(current.collaboration.assertTaskAccess(todo.id, source.id).projectId).toBe(expected);
  };
  return { dir, ...app, a, b, source, lead, side, member, team, shared, check, submit };
}

describe("project ownership", () => {
  it("moves the owned conversations and private team but leaves the shared team behind", async () => {
    const { dir, db, log, a, b, service, source, check, submit } = await fixture();
    check(db, a);
    const original = log.getPath(source.id);
    service.setConversationProject(source.id, b);
    check(db, b);
    expect(log.getPath(source.id)).toBe(original);
    expect(submit(b).projectId).toBe(b);
    db.close();
    const next = start(dir);
    check(next.db, b);
    next.projector.checkpointInactiveConversations();
    next.db.close();
    check(start(dir).db, b);
  });

  it("keeps moved conversations recoverable when the old project and the index are gone", async () => {
    const { dir, db, service, source, side, a, b, team } = await fixture();
    service.renameConversation(source.id, "Before the move");
    service.setConversationProject(source.id, b);
    db.deleteProject(a);
    db.close();
    const next = start(dir);
    expect(next.db.getConversation(source.id).projectId).toBe(b);
    expect(next.db.getConversation(side.id).projectId).toBe(b);
    expect(next.db.getTeamInstance(team.id).projectId).toBe(b);
    expect(() => next.service.setConversationProject(source.id, a)).toThrow(/not found/i);
    expect(next.db.getConversation(source.id).projectId).toBe(b);
  });

  it("moves a cold project tree without loading its timelines", async () => {
    const { dir, db, b, source, check, projector } = await fixture();
    projector.checkpointInactiveConversations();
    db.close();
    const next = start(dir);
    const read = vi.spyOn(next.log, "read");
    next.service.setConversationProject(source.id, b);
    expect(read).not.toHaveBeenCalled();
    check(next.db, b);
    next.db.close();
    check(start(dir).db, b);
  });

  it("remembers moving a project Team even when the name is unchanged", async () => {
    const { dir, db, a, b, service, shared, check } = await fixture();
    const teamId = shared.teamId;
    const lead = service.createConversation(a, { teamId, threadKind: "team_lead" });
    db.setTeamInstanceRoot(shared.id, lead.id);
    db.bindTeamExecutionConversation({
      teamId, teamInstanceId: shared.id, conversationId: lead.id, projectId: a, sourceConversationId: null,
    });
    const coordinator = service.createConversation(a);
    db.collaboration.bindCoordinatorConversation(shared.id, "owner", coordinator.id);
    check(db, a);
    service.renameTeamInstance({ teamInstanceId: shared.id, projectId: b, name: shared.name });
    db.close();
    const next = start(dir);
    expect(next.db.getTeamInstance(shared.id).projectId).toBe(b);
    expect(next.db.getConversation(lead.id).projectId).toBe(b);
    expect(next.db.getConversation(coordinator.id).projectId).toBe(b);
  });

  it("leaves an explicitly remote subagent in its own project", async () => {
    const { dir, db, b, service, source } = await fixture();
    const remote = randomUUID();
    const root = path.join(dir, remote);
    db.saveProject({ id: remote, isPinned: false, name: "remote", rootPath: root, showTeamsInNavigator: false });
    const child = service.createOrdinarySubagent({
      parentConversationId: source.id, title: "remote", agent: null, avatarIcon: null, modelSelection: null,
      permissionMode: "read_only", targetWorkspace: { projectId: remote, workspaceRootPath: root },
    });
    service.setConversationProject(source.id, b);
    expect(db.getConversation(child.id).projectId).toBe(remote);
    db.close();
    expect(start(dir).db.getConversation(child.id).projectId).toBe(remote);
  });

  it("prevents a queued team workflow or a detached project from silently changing workspace", async () => {
    const { db, a, b, service, source, check, submit } = await fixture();
    expect(() => service.setConversationProject(source.id, null)).toThrow(/project/i);
    submit(a);
    expect(() => service.setConversationProject(source.id, b)).toThrow(/active/i);
    check(db, a);
  });

  it("restores the previous project after a journal failure, even after restart", async () => {
    const { dir, db, a, b, log, service, source, check } = await fixture();
    const append = log.journal.append.bind(log.journal);
    vi.spyOn(log.journal, "append").mockImplementation((id, input) => {
      if (id === source.id) throw new Error("write failed");
      return append(id, input);
    });
    expect(() => service.setConversationProject(source.id, b)).toThrow("write failed");
    check(db, a);
    db.close();
    check(start(dir).db, a);
  });
});
