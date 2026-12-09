import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";

import { AgentDatabase } from "./agent-database.js";

it("reuses a connection's conversation SQL without caching rows or reading the discarded persistent tables", () => {
  const database = new AgentDatabase(":memory:");
  const prepare = vi.spyOn(DatabaseSync.prototype, "prepare");
  try {
    const main = database.createConversation(null);
    expect(database.getConversation(main.id)).toMatchObject({ title: main.title, activeRunId: null });
    database.renameConversation(main.id, "fresh title");
    expect(database.getConversation(main.id).title).toBe("fresh title");
    database.setConversationPermissionMode(main.id, "read_only");
    expect(database.getConversation(main.id).permissionMode).toBe("read_only");

    database.activateVolatileConversationProjection();
    expect(() => database.getConversation(main.id)).toThrow("Conversation was not found");
    database.finalizeJsonlConversationStorage();
    const current = database.createConversation(null);
    const { runId } = database.createRunWithUserMessage(current.id, "fixture", "model");
    expect(database.getConversation(current.id)).toMatchObject({ activeRunId: runId, lastRunStatus: "queued" });
    database.finishRun(runId, "cancelled", null);
    expect(database.getConversation(current.id)).toMatchObject({ activeRunId: null, lastRunStatus: "cancelled" });
    expect(prepare.mock.calls.filter(([sql]) => sql.includes("WITH RECURSIVE execution_ancestors"))).toHaveLength(1);
  } finally {
    prepare.mockRestore();
    database.close();
  }
});
