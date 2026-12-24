import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentDatabase } from "./agent-database.js";

const tempDirs: string[] = [];
const openedDatabases = new Set<AgentDatabase>();

afterEach(async () => {
  for (const db of openedDatabases) {
    if (db.isOpen()) db.close();
  }
  openedDatabases.clear();
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { force: true, recursive: true });
  }
});

describe("multi-root project storage", () => {
  it("persists root_paths_json across saves, primary swaps, and narrowing back to single root", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-multi-root-db-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "fixture.sqlite");

    const db = new AgentDatabase(dbPath);
    openedDatabases.add(db);
    const id = randomUUID();
    const first = path.join(dir, "frontend");
    const second = path.join(dir, "backend");

    db.saveProject({
      id,
      isPinned: false,
      name: "组合项目",
      rootPath: first,
      rootPaths: [first, second],
      showTeamsInNavigator: false,
    });
    expect(db.listProjects()).toEqual([
      {
        id,
        isPinned: false,
        name: "组合项目",
        rootPath: first,
        rootPaths: [first, second],
      },
    ]);

    db.saveProject({
      id,
      isPinned: true,
      name: "后端优先",
      rootPath: second,
      rootPaths: [second, first],
      showTeamsInNavigator: false,
    });
    expect(db.listProjects()).toEqual([
      {
        id,
        isPinned: true,
        name: "后端优先",
        rootPath: second,
        rootPaths: [second, first],
      },
    ]);

    db.saveProject({
      id,
      isPinned: true,
      name: "单目录",
      rootPath: second,
      showTeamsInNavigator: false,
    });
    expect(db.listProjects()).toEqual([
      {
        id,
        isPinned: true,
        name: "单目录",
        rootPath: second,
      },
    ]);
  });
});
