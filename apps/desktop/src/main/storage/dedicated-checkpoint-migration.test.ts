import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";

import { migrateUnifiedGraphCheckpoints } from "./dedicated-checkpoint-migration.js";
import { LANGGRAPH_CHECKPOINT_BLOBS_SCHEMA } from "./langgraph-checkpoint-schema.js";

const CORE_SCHEMA = "CREATE TABLE langgraph_checkpoints ("
  + "thread_id TEXT NOT NULL, checkpoint_ns TEXT NOT NULL, checkpoint_id TEXT NOT NULL, parent_checkpoint_id TEXT,"
  + "checkpoint_type TEXT NOT NULL, checkpoint_blob BLOB NOT NULL, metadata_type TEXT NOT NULL, metadata_blob BLOB NOT NULL,"
  + "created_at TEXT NOT NULL, PRIMARY KEY(thread_id, checkpoint_ns, checkpoint_id));"
  + "CREATE TABLE langgraph_checkpoint_writes ("
  + "thread_id TEXT NOT NULL, checkpoint_ns TEXT NOT NULL, checkpoint_id TEXT NOT NULL, task_id TEXT NOT NULL,"
  + "write_idx INTEGER NOT NULL, channel TEXT NOT NULL, value_type TEXT NOT NULL, value_blob BLOB NOT NULL,"
  + "created_at TEXT NOT NULL, PRIMARY KEY(thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx));";

const insert = (database: DatabaseSync, table: string, values: SQLInputValue[]) =>
  database.prepare("INSERT INTO " + table + " VALUES (" + values.map(() => "?").join(",") + ")").run(...values);

function inIsolatedDatabases(run: (paths: { source: string; dedicated: string }) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), "aster-isolated-checkpoint-import-"));
  try {
    run({ source: path.join(root, " unified #old.sqlite"), dedicated: path.join(root, "graph.sqlite") });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function seedOld(source: string, includeBlobs = true): void {
  const database = new DatabaseSync(source);
  try {
    database.exec(CORE_SCHEMA);
    if (includeBlobs) database.exec(LANGGRAPH_CHECKPOINT_BLOBS_SCHEMA);
    const now = "2026-12-08T00:00:00.000Z";
    const type = includeBlobs ? "channels-v1:json" : "json";
    insert(database, "langgraph_checkpoints", ["run-1", "namespace", "checkpoint-1", null, type,
      new Uint8Array([0x61, 0x00, 0xfe]), "bytes", new Uint8Array([0xff]), now]);
    insert(database, "langgraph_checkpoints", ["run-1", "namespace", "checkpoint-2", "checkpoint-1", type,
      new Uint8Array([0x62]), "bytes", new Uint8Array(), now]);
    insert(database, "langgraph_checkpoint_writes", ["run-1", "namespace", "standalone-pending", "task-1", -2, "channel",
      includeBlobs ? "channel-ref-v1" : "old-bytes", new TextEncoder().encode("version-1"), now]);
    if (includeBlobs) {
      insert(database, "langgraph_checkpoint_blobs", ["run-1", "namespace", "channel", "version-1",
        "bytes", new Uint8Array([0, 128, 255])]);
      insert(database, "langgraph_checkpoint_blobs", ["run-1", "namespace", "channel", "version-2",
        "channel-ref-v1", new TextEncoder().encode("version-1")]);
    }
  } finally {
    database.close();
  }
}

function openDestination(pathname: string): DatabaseSync {
  const destination = new DatabaseSync(pathname);
  destination.exec(CORE_SCHEMA + LANGGRAPH_CHECKPOINT_BLOBS_SCHEMA);
  return destination;
}

function existsMarker(database: DatabaseSync): boolean {
  return database.prepare("SELECT 1 FROM sqlite_schema WHERE name='unified_checkpoint_import'").get() !== undefined;
}

describe("migrateUnifiedGraphCheckpoints", () => {
  it.each([true, false])("copies exact original facts and opens on later starts with no old source (%s blobs)", includeBlobs => {
    inIsolatedDatabases(({ source, dedicated }) => {
      seedOld(source, includeBlobs);
      const originalFile = readFileSync(source);
      const destination = openDestination(dedicated);
      try {
        migrateUnifiedGraphCheckpoints(destination, source);
        expect(existsMarker(destination)).toBe(true);
        expect(readFileSync(source)).toEqual(originalFile);
        const legacy = new DatabaseSync(source, { readOnly: true });
        try {
          const tables = ["langgraph_checkpoints", "langgraph_checkpoint_writes",
            ...(includeBlobs ? ["langgraph_checkpoint_blobs"] : [])];
          for (const table of tables) {
            expect(destination.prepare("SELECT * FROM " + table + " ORDER BY rowid").all())
              .toEqual(legacy.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
          }
        } finally {
          legacy.close();
        }
        destination.exec("DELETE FROM langgraph_checkpoint_writes");
      } finally {
        destination.close();
      }
      const reopened = new DatabaseSync(dedicated);
      try {
        migrateUnifiedGraphCheckpoints(reopened, source + ".unavailable");
        expect(reopened.prepare("SELECT count(*) AS count FROM langgraph_checkpoint_writes").get()?.count).toBe(0);
        expect(reopened.prepare("SELECT version FROM unified_checkpoint_import").all()).toEqual([{ version: 1 }]);
      } finally { reopened.close(); }
    });
  });

  it("rolls back all earlier rows and the marker on a later SQLite insert failure, then permits retry", () => {
    inIsolatedDatabases(({ source, dedicated }) => {
      seedOld(source);
      const originalFile = readFileSync(source);
      const destination = openDestination(dedicated);
      try {
        destination.exec("CREATE TRIGGER fail_blob BEFORE INSERT ON langgraph_checkpoint_blobs BEGIN SELECT RAISE(ABORT, 'inject fault'); END");
        expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow("inject fault");
        expect(existsMarker(destination)).toBe(false);
        for (const table of ["langgraph_checkpoints", "langgraph_checkpoint_writes", "langgraph_checkpoint_blobs"]) {
          expect(destination.prepare("SELECT count(*) AS count FROM " + table).get()?.count).toBe(0);
        }
        expect(readFileSync(source)).toEqual(originalFile);
        destination.exec("DROP TRIGGER fail_blob");
        migrateUnifiedGraphCheckpoints(destination, source);
        expect(existsMarker(destination)).toBe(true);
      } finally { destination.close(); }
    });
  });

  it("rejects missing source graph schema, missing bytes and corrupt source rather than marking success", () => {
    inIsolatedDatabases(({ source, dedicated }) => {
      const destination = openDestination(dedicated);
      try {
        expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow();
        const badSchema = new DatabaseSync(source);
        try {
          expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow("missing langgraph_checkpoints");
          badSchema.exec(CORE_SCHEMA);
          badSchema.prepare("ALTER TABLE langgraph_checkpoints DROP COLUMN metadata_blob").run();
          expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow("metadata_blob");
        } finally { badSchema.close(); }
        expect(existsMarker(destination)).toBe(false);
        rmSync(source);
        // A truncated database page must not be mistaken for a fresh source.
        const bytes = new TextEncoder().encode("not a database");
        writeFileSync(source, bytes);
        expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow();
        expect(new Uint8Array(readFileSync(source))).toEqual(bytes);
        expect(existsMarker(destination)).toBe(false);
      } finally { destination.close(); }
    });
  });


  it("copies one consistent committed WAL snapshot across all three tables", () => {
    inIsolatedDatabases(({ source, dedicated }) => {
      seedOld(source);
      const writer = new DatabaseSync(source);
      const destination = openDestination(dedicated);
      try {
        writer.exec("PRAGMA journal_mode = WAL");
        destination.function("write_legacy_after_snapshot", () => {
          insert(writer, "langgraph_checkpoint_blobs", [
            "run-later", "", "channel", "version", "bytes", new Uint8Array([11]),
          ]);
          return null;
        });
        destination.exec("CREATE TRIGGER advance_legacy AFTER INSERT ON langgraph_checkpoints WHEN NEW.checkpoint_id = 'checkpoint-1'"
          + " BEGIN SELECT write_legacy_after_snapshot(); END");
        migrateUnifiedGraphCheckpoints(destination, source);
        expect(writer.prepare("SELECT count(*) AS count FROM langgraph_checkpoint_blobs").get()?.count).toBe(3);
        expect(destination.prepare("SELECT count(*) AS count FROM langgraph_checkpoint_blobs").get()?.count).toBe(2);
        expect(existsMarker(destination)).toBe(true);
      } finally { destination.close(); writer.close(); }
    });
  });

  it("checks actual destination bytes and rejects unknown marker versions without reopening old paths", () => {
    inIsolatedDatabases(({ source, dedicated }) => {
      seedOld(source);
      const destination = openDestination(dedicated);
      try {
        destination.exec("CREATE TRIGGER mutate_blob AFTER INSERT ON langgraph_checkpoint_blobs"
          + " BEGIN UPDATE langgraph_checkpoint_blobs SET value_blob = x'00' WHERE NEW.rowid = rowid; END");
        expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow("byte verification failed");
        expect(existsMarker(destination)).toBe(false);
        destination.exec("DROP TRIGGER mutate_blob");
        migrateUnifiedGraphCheckpoints(destination, source);
        destination.exec("UPDATE unified_checkpoint_import SET version = 2");
        expect(() => migrateUnifiedGraphCheckpoints(destination, source + ".unavailable"))
          .toThrow("Unsupported unified graph checkpoint import version");
      } finally { destination.close(); }
    });
  });

  it("refuses both a shared source file and pre-existing unverified checkpoint facts", () => {
    inIsolatedDatabases(({ source, dedicated }) => {
      seedOld(source);
      const destination = openDestination(dedicated);
      try {
        expect(() => migrateUnifiedGraphCheckpoints(destination, dedicated)).toThrow("must be different files");
        insert(destination, "langgraph_checkpoint_blobs", ["run-1", "", "channel", "version",
          "bytes", new Uint8Array([123])]);
        expect(() => migrateUnifiedGraphCheckpoints(destination, source)).toThrow("contains unverified data");
        expect(destination.prepare("SELECT hex(value_blob) AS bytes FROM langgraph_checkpoint_blobs").get()?.bytes).toBe("7B");
        expect(existsMarker(destination)).toBe(false);
      } finally { destination.close(); }
    });
  });
});
