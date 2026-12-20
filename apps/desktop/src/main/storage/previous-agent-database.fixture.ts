import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";
import { migrateAgentDatabaseSchema } from "./agent-schema-migrations.js";
import { DatabaseMigrationRunner } from "./database-migration-runner.js";

import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { AgentDatabase } from "./agent-database.js";

/** Use the real migration prefix for each test, including the former template schema. */
function atVersion<T>(version: number, open: () => T): T {
  const spy = vi.spyOn(DatabaseMigrationRunner.prototype, "run").mockImplementationOnce(function (
    this: DatabaseMigrationRunner, migrations,
  ) {
    spy.mockRestore();
    this.run(migrations.filter(migration => migration.version <= version));
  });
  try { return open(); } finally { spy.mockRestore(); }
}

export function createPreviousDatabase(file: string, version: number): DatabaseSync {
  return atVersion(version, () => {
    const db = new DatabaseSync(file);
    try {
      migrateAgentDatabaseSchema(db, () => false);
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  });
}

export function openVersion36Database(file: string, seedTeams = false): AgentDatabase {
  const database = atVersion(36, () => new AgentDatabase(file));
  if (!seedTeams) return database;
  const legacy = new DatabaseSync(file);
  try {
    const now = new Date().toISOString();
    for (const team of DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams) {
      legacy.prepare(`INSERT INTO teams (id, name, description, enabled, lead_agent_id, instructions,
        max_workers, project_scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(team.id, team.name, team.description, Number(team.enabled), team.leadAgentId,
          team.instructions, team.maxWorkers, team.projectScope, now, now);
      team.memberIds.forEach((id, i) => {
        const member = team.memberConfigurations[id];
        legacy.prepare("INSERT INTO team_members VALUES (?, ?, ?, ?, ?)")
          .run(team.id, id, i, member?.role ?? "", member?.instructions ?? "");
      });
    }
  } finally { legacy.close(); }
  database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  return database;
}
