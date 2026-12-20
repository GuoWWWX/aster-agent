import { SerializedCheckpointSaver } from "./serialized-checkpoint-saver.js";
import { SqliteCheckpointStorage } from "./sqlite-checkpoint-storage.js";

/** Default unified-database saver. No install or startup path opts into a sidecar. */
export class NodeSqliteCheckpointSaver extends SerializedCheckpointSaver {
  private readonly localStorage: SqliteCheckpointStorage;

  public constructor(databasePath: string, options: { initializeSchema?: boolean } = {}) {
    const storage = new SqliteCheckpointStorage(databasePath, options);
    super(storage);
    this.localStorage = storage;
  }

  public close(): void {
    this.clearSerializationCache();
    this.localStorage.close();
  }
}
