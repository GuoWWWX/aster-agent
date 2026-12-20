import { parentPort, workerData } from "node:worker_threads";
import type { CheckpointArguments } from "./checkpoint-storage-types.js";
import { SqliteCheckpointStorage } from "./sqlite-checkpoint-storage.js";
import {
  CHECKPOINT_WORKER_MESSAGE_BYTES,
  CHECKPOINT_WORKER_REQUEST_LIMIT,
  checkpointPayloadSize,
  copyCheckpointPayload,
  hasLargeResult,
  type CheckpointWorkerOptions,
  type CheckpointWorkerRequest,
  type CheckpointWorkerResponse,
} from "./worker-checkpoint-storage.js";

type Request = Extract<CheckpointWorkerRequest, { kind: "request" }>;

const port = parentPort;
if (port === null) throw new Error("Graph checkpoint storage must run in a Worker.");

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message.slice(0, 2_048) : "Graph checkpoint Worker operation failed.";
}

function readOptions(value: unknown): CheckpointWorkerOptions {
  if (typeof value !== "object" || value === null || !("databasePath" in value)
    || typeof value.databasePath !== "string" || value.databasePath.length === 0 || value.databasePath.length > 32_768) {
    throw new Error("Graph checkpoint Worker requires its database path.");
  }
  if ("legacySourcePath" in value) {
    if (typeof value.legacySourcePath !== "string" || value.legacySourcePath.length === 0 || value.legacySourcePath.length > 32_768) {
      throw new Error("Invalid Graph checkpoint migration source path.");
    }
    return { databasePath: value.databasePath, legacySourcePath: value.legacySourcePath };
  }
  return { databasePath: value.databasePath };
}

function bootstrap(): SqliteCheckpointStorage | undefined {
  try {
    const { databasePath, legacySourcePath } = readOptions(workerData);
    return new SqliteCheckpointStorage(databasePath, {
      ...(legacySourcePath === undefined ? {} : { legacySourcePath }),
      workerByteLimit: CHECKPOINT_WORKER_MESSAGE_BYTES,
    });
  } catch (error) {
    port?.postMessage({ kind: "startup_failed", message: failureMessage(error) } satisfies CheckpointWorkerResponse);
    port?.close();
    return undefined;
  }
}

const storage = bootstrap();
if (storage !== undefined) {
  const deferredReads: Request[] = [];
  let readCredit: number | undefined;
  let accepted = 0;

  const run = async (request: Request): Promise<void> => {
    let result: unknown;
    let reply: { payload: unknown; transfers: ArrayBuffer[] };
    try {
      checkpointPayloadSize(request.args);
      result = await storage.request(request.operation, request.args as CheckpointArguments<typeof request.operation>);
      checkpointPayloadSize(result);
      reply = copyCheckpointPayload(result);
    } catch (error) {
      if (!request.largeResult) accepted -= 1;
      port.postMessage({ kind: "operation_failed", id: request.id, largeResult: request.largeResult,
        message: failureMessage(error) } satisfies CheckpointWorkerResponse);
      return;
    }
    if (!request.largeResult) accepted -= 1;
    port.postMessage({ kind: "result", id: request.id, result: reply.payload, largeResult: request.largeResult } satisfies CheckpointWorkerResponse, reply.transfers);
  };

  const start = (request: Request): void => {
    if (request.largeResult) readCredit = request.id;
    void run(request).catch((error: unknown) => {
      // If the reply could not be framed or sent, fail the transport rather
      // than tell Main to re-run a transaction with unknown durability.
      setImmediate(() => { throw error instanceof Error ? error : new Error("Graph checkpoint RPC reply failed.", { cause: error }); });
    });
  };

  port.on("message", (request: CheckpointWorkerRequest) => {
    if (request.kind === "request") {
      if (accepted >= CHECKPOINT_WORKER_REQUEST_LIMIT
        || !Number.isSafeInteger(request.id) || request.id <= 0
        || request.largeResult !== hasLargeResult(request.operation)) {
        throw new Error("Invalid Graph checkpoint Worker request.");
      }
      accepted += 1;
      if (request.largeResult && readCredit !== undefined) deferredReads.push(request);
      else start(request);
      return;
    }
    if (request.kind === "release_result") {
      if (request.id !== readCredit) throw new Error("Invalid Graph checkpoint response credit.");
      accepted -= 1;
      readCredit = undefined;
      const next = deferredReads.shift();
      if (next !== undefined) start(next);
      return;
    }
    if (request.kind !== "close" || accepted !== 0 || readCredit !== undefined) {
      throw new Error("Graph checkpoint Worker cannot close with pending operations.");
    }
    storage.close();
    port.postMessage({ kind: "closed" } satisfies CheckpointWorkerResponse);
    port.close();
  });
  port.postMessage({ kind: "ready" } satisfies CheckpointWorkerResponse);
}
