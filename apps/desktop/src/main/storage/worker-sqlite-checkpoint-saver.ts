import { SerializedCheckpointSaver } from "./serialized-checkpoint-saver.js";
import { WorkerCheckpointStorage } from "./worker-checkpoint-storage.js";

const MAX_DECODED_CHECKPOINT_VALUE_BYTES = 128 * 1024 * 1024;

/**
 * Isolated acceptance implementation. Production continues to start with its
 * unified database until sidecar backup, recovery and downgrade are specified.
 */
export class WorkerSqliteCheckpointSaver extends SerializedCheckpointSaver {
  private constructor(private readonly workerStorage: WorkerCheckpointStorage) {
    super(workerStorage, MAX_DECODED_CHECKPOINT_VALUE_BYTES);
  }

  public static async open(
    workerPath: string,
    options: { databasePath: string; legacySourcePath?: string },
  ): Promise<WorkerSqliteCheckpointSaver> {
    return new WorkerSqliteCheckpointSaver(await WorkerCheckpointStorage.open(workerPath, options));
  }

  public async close(): Promise<void> {
    this.clearSerializationCache();
    try { await this.workerStorage.close(); }
    finally { this.clearSerializationCache(); }
  }
}
