/** The storage owner accepts typed bytes, never LangGraph objects or callbacks. */
export type CheckpointBytes = { type: string; value: Uint8Array };

export type CheckpointThread = { threadId: string; namespace: string };

export type CheckpointKey = CheckpointThread & { checkpointId: string };

export type CheckpointChannelKey = { channel: string; version: string };

export type CheckpointLookup = CheckpointThread & { checkpointId?: string };

export type CheckpointPendingBytes = CheckpointBytes & { taskId: string; channel: string };

export type CheckpointRecord = CheckpointKey & {
  parentCheckpointId: string | null;
  checkpoint: CheckpointBytes;
  metadata: CheckpointBytes;
  pending: readonly CheckpointPendingBytes[];
};

export type CheckpointListCursor = CheckpointKey;

export type CheckpointKeyPage = {
  threadId?: string;
  namespace?: string;
  checkpointId?: string;
  beforeCheckpointId?: string;
  cursor?: CheckpointListCursor;
};

export type CheckpointChannels = CheckpointThread & { keys: readonly CheckpointChannelKey[] };

export type CheckpointWrite = CheckpointKey & {
  parentCheckpointId: string | null;
  checkpoint: CheckpointBytes;
  metadata: CheckpointBytes;
  blobs: readonly (CheckpointChannelKey & CheckpointBytes)[];
};

export type CheckpointPendingWrite = CheckpointKey & {
  taskId: string;
  writes: readonly (CheckpointBytes & { channel: string; mappedIndex: number })[];
};

type Operations = {
  read: { input: CheckpointLookup; output: CheckpointRecord | null };
  listKeys: { input: CheckpointKeyPage; output: readonly CheckpointKey[] };
  hasChannels: { input: CheckpointChannels; output: readonly boolean[] };
  readChannels: { input: CheckpointChannels; output: readonly CheckpointBytes[] };
  put: { input: CheckpointWrite; output: null };
  putWrites: { input: CheckpointPendingWrite; output: null };
  deleteThreads: { input: { threadIds: readonly string[] }; output: null };
};

export type CheckpointOperation = keyof Operations;
export type CheckpointArguments<K extends CheckpointOperation> = Operations[K]["input"];
export type CheckpointResult<K extends CheckpointOperation> = Operations[K]["output"];

export interface CheckpointStorage {
  request<K extends CheckpointOperation>(operation: K, input: CheckpointArguments<K>): Promise<CheckpointResult<K>>;
  close(): void | Promise<void>;
}

export const CHECKPOINT_LIST_KEY_PAGE_SIZE = 32;
export const CHECKPOINT_CHANNEL_REFERENCE_TYPE = "channel-ref-v1";
