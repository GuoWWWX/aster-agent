import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { constants, deflate, inflate } from "node:zlib";
import { BaseCheckpointSaver, getCheckpointId, WRITES_IDX_MAP, type ChannelVersions, type Checkpoint,
  type CheckpointListOptions, type CheckpointMetadata, type CheckpointTuple, type PendingWrite } from "@langchain/langgraph-checkpoint";
import type { RunnableConfig } from "@langchain/core/runnables";

import { CHECKPOINT_CHANNEL_REFERENCE_TYPE, CHECKPOINT_LIST_KEY_PAGE_SIZE,
  type CheckpointBytes, type CheckpointChannelKey, type CheckpointKeyPage,
  type CheckpointRecord, type CheckpointStorage } from "./checkpoint-storage-types.js";

const MAX_KEY_LENGTH = 512;
const MAX_NAMESPACE_LENGTH = 8_192;
const COMPRESSION_THRESHOLD = 64 * 1024;
const COMPRESSED_TYPE_PREFIX = "deflate:";
const VERSIONED_TYPE_PREFIX = "channels-v1:";
const compress = promisify(deflate);
const decompress = promisify(inflate);

function configurableRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function configurableValue(config: RunnableConfig, key: string): string | undefined {
  const value = configurableRecord(config.configurable)?.[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`Checkpoint config ${key} must be a string.`);
  return value;
}

function requiredThreadId(config: RunnableConfig): string {
  const threadId = configurableValue(config, "thread_id");
  if (threadId === undefined || threadId.length === 0) {
    throw new Error("LangGraph Checkpoint requires configurable.thread_id.");
  }
  return safeKey("thread_id", threadId);
}

function checkpointNamespace(config: RunnableConfig): string {
  return safeKey("checkpoint_ns", configurableValue(config, "checkpoint_ns") ?? "", true, MAX_NAMESPACE_LENGTH);
}

function safeKey(name: string, value: string, allowEmpty = false, maxLength = MAX_KEY_LENGTH): string {
  if ((!allowEmpty && value.length === 0) || value.length > maxLength) {
    throw new Error(`Checkpoint ${name} is empty or too long.`);
  }
  return value;
}

function checkpointConfig(threadId: string, namespace: string, checkpointId: string): RunnableConfig {
  return { configurable: { checkpoint_id: checkpointId, checkpoint_ns: namespace, thread_id: threadId } };
}

/** Owns LangGraph serde and graph semantics independently of which executor owns SQLite. */
export class SerializedCheckpointSaver extends BaseCheckpointSaver {
  private readonly channelContent = new Map<string, Map<string, { hash: string; version: string }>>();

  public constructor(
    private readonly storage: CheckpointStorage,
    private readonly maxDecodedBytes?: number,
  ) {
    super();
  }

  protected clearSerializationCache(): void {
    this.channelContent.clear();
  }

  public async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const checkpointId = getCheckpointId(config);
    const row = await this.storage.request("read", {
      threadId: requiredThreadId(config),
      namespace: checkpointNamespace(config),
      ...(checkpointId.length === 0 ? {} : { checkpointId: safeKey("checkpoint_id", checkpointId) }),
    });
    if (row === null) return undefined;
    return this.toTuple(row);
  }

  public async *list(config: RunnableConfig, options: CheckpointListOptions = {}): AsyncGenerator<CheckpointTuple> {
    const threadId = configurableValue(config, "thread_id");
    const namespace = configurableValue(config, "checkpoint_ns");
    const checkpointId = configurableValue(config, "checkpoint_id");
    const beforeId = options.before === undefined ? undefined : configurableValue(options.before, "checkpoint_id");
    const page: CheckpointKeyPage = {
      ...(threadId === undefined ? {} : { threadId: safeKey("thread_id", threadId) }),
      ...(namespace === undefined ? {} : { namespace: safeKey("checkpoint_ns", namespace, true, MAX_NAMESPACE_LENGTH) }),
      ...(checkpointId === undefined ? {} : { checkpointId: safeKey("checkpoint_id", checkpointId) }),
      ...(beforeId === undefined ? {} : { beforeCheckpointId: safeKey("before_checkpoint_id", beforeId) }),
    };
    let remaining = options.limit ?? Infinity;
    // The closure does not keep an SQLite cursor/transaction open between the
    // consumer's awaits. Keys are a total order even when IDs repeat across Runs.
    while (remaining > 0) {
      const keys = await this.storage.request("listKeys", page);
      for (const key of keys) {
        const row = await this.storage.request("read", key);
        if (row === null) continue;
        const metadata = await this.deserialize(row.metadata) as CheckpointMetadata;
        const metadataRecord = metadata as unknown as Record<string, unknown>;
        if (options.filter !== undefined && !Object.entries(options.filter)
          .every(([name, value]) => metadataRecord[name] === value)) continue;
        yield await this.toTuple(row, metadata);
        remaining -= 1;
        if (remaining <= 0) return;
      }
      if (keys.length < CHECKPOINT_LIST_KEY_PAGE_SIZE) return;
      page.cursor = keys.at(-1)!;
    }
  }

  public async put(
    config: RunnableConfig, checkpoint: Checkpoint, metadata: CheckpointMetadata, _newVersions: ChannelVersions,
  ): Promise<RunnableConfig> {
    void _newVersions;
    const threadId = requiredThreadId(config);
    const namespace = checkpointNamespace(config);
    const checkpointId = safeKey("checkpoint_id", checkpoint.id);
    const parentId = configurableValue(config, "checkpoint_id");
    const [stored, metadataBytes] = await Promise.all([
      this.serializeCheckpoint(threadId, namespace, checkpoint),
      this.serialize(metadata),
    ]);
    await this.storage.request("put", {
      threadId, namespace, checkpointId,
      parentCheckpointId: parentId === undefined ? null : safeKey("parent_checkpoint_id", parentId),
      checkpoint: { type: `${VERSIONED_TYPE_PREFIX}${stored.type}`, value: stored.value },
      metadata: metadataBytes,
      blobs: stored.blobs.map(({ channel, version, type, value }) => ({ channel, version, type, value })),
    });
    // Publish the in-memory alias index strictly after the durable commit.
    const content = this.channelContent.get(threadId) ?? new Map<string, { hash: string; version: string }>();
    for (const blob of stored.blobs) {
      content.set(JSON.stringify([namespace, blob.channel]), { hash: blob.hash, version: blob.sourceVersion });
    }
    this.channelContent.set(threadId, content);
    return checkpointConfig(threadId, namespace, checkpointId);
  }

  public async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string): Promise<void> {
    const threadId = requiredThreadId(config);
    const namespace = checkpointNamespace(config);
    const checkpointId = configurableValue(config, "checkpoint_id");
    if (checkpointId === undefined) throw new Error("LangGraph writes require checkpoint_id.");
    safeKey("checkpoint_id", checkpointId);
    safeKey("task_id", taskId);
    const serialized = await Promise.all(writes.map(async ([channel, value], index) => {
      const data = await this.serializeChannel(threadId, namespace, channel, value);
      return { type: data.type, value: data.value, channel, mappedIndex: WRITES_IDX_MAP[channel] ?? index };
    }));
    await this.storage.request("putWrites", { threadId, namespace, checkpointId, taskId, writes: serialized });
  }

  public async deleteThread(threadId: string): Promise<void> {
    await this.deleteThreads([threadId]);
  }

  public async deleteThreads(threadIds: readonly string[]): Promise<void> {
    const ids = [...new Set(threadIds)].map(id => safeKey("thread_id", id));
    if (ids.length === 0) return;
    await this.storage.request("deleteThreads", { threadIds: ids });
    for (const id of ids) this.channelContent.delete(id);
  }

  private async toTuple(row: CheckpointRecord, matchingMetadata?: CheckpointMetadata): Promise<CheckpointTuple> {
    const { threadId, namespace, checkpointId } = row;
    const versioned = row.checkpoint.type.startsWith(VERSIONED_TYPE_PREFIX);
    const checkpoint = await this.deserialize({
      type: versioned ? row.checkpoint.type.slice(VERSIONED_TYPE_PREFIX.length) : row.checkpoint.type,
      value: row.checkpoint.value,
    }) as Checkpoint & { _aster_channel_refs?: unknown };
    if (versioned) {
      const references = configurableRecord(checkpoint._aster_channel_refs);
      if (references === undefined) throw new Error("Checkpoint channel references are invalid.");
      const keys = Object.entries(references).map(([channel, version]): CheckpointChannelKey => {
        if (typeof version !== "string") throw new Error("Checkpoint channel version is invalid.");
        return { channel, version };
      });
      const raw = keys.length === 0 ? [] : await this.storage.request("readChannels", { threadId, namespace, keys });
      if (raw.length !== keys.length) throw new Error("Checkpoint storage returned incomplete channel data.");
      const channels = await Promise.all(keys.map(async ({ channel }, i) => [channel, await this.deserialize(raw[i]!)] as const));
      checkpoint.channel_values = { ...checkpoint.channel_values, ...Object.fromEntries(channels) };
      delete checkpoint._aster_channel_refs;
    }
    const metadata = matchingMetadata ?? await this.deserialize(row.metadata) as CheckpointMetadata;
    const pendingWrites = await Promise.all(row.pending.map(async (write) => [
      write.taskId, write.channel, await this.deserialize(write),
    ] as [string, string, unknown]));
    const parent = row.parentCheckpointId === null ? undefined
      : checkpointConfig(threadId, namespace, safeKey("parent_checkpoint_id", row.parentCheckpointId));
    return {
      config: checkpointConfig(threadId, namespace, checkpointId),
      checkpoint, metadata,
      ...(parent === undefined ? {} : { parentConfig: parent }),
      ...(pendingWrites.length === 0 ? {} : { pendingWrites }),
    };
  }

  private async serialize(value: unknown): Promise<CheckpointBytes> {
    const [type, bytes] = await this.serde.dumpsTyped(value);
    return this.compressSerialized(type, bytes);
  }

  private async compressSerialized(type: string, bytes: Uint8Array): Promise<CheckpointBytes> {
    this.validateDecodeSize(bytes.byteLength);
    if (bytes.byteLength < COMPRESSION_THRESHOLD) return { type, value: bytes };
    const compressed = await compress(bytes, { level: constants.Z_BEST_SPEED });
    return compressed.byteLength < bytes.byteLength
      ? { type: `${COMPRESSED_TYPE_PREFIX}${type}`, value: compressed }
      : { type, value: bytes };
  }

  private async serializeCheckpoint(threadId: string, namespace: string, checkpoint: Checkpoint) {
    const inline = { ...checkpoint.channel_values };
    const references = new Map<string, string>();
    const versions = Object.entries(checkpoint.channel_values).flatMap(([channel, value]) => {
      const channelVersion = checkpoint.channel_versions[channel];
      if (channelVersion === undefined) return [];
      const version = JSON.stringify(channelVersion);
      references.set(channel, version);
      delete inline[channel];
      return [{ channel, version, value }];
    });
    const existing = versions.length === 0 ? [] : await this.storage.request("hasChannels", {
      threadId, namespace, keys: versions.map(({ channel, version }) => ({ channel, version })),
    });
    if (existing.length !== versions.length) throw new Error("Checkpoint storage returned incomplete existence results.");
    const candidates = await Promise.all(versions.map(async ({ channel, value, version }, index) => {
      if (existing[index]) return null;
      const serialized = await this.serializeChannel(threadId, namespace, channel, value, version);
      return { channel, version, ...serialized, sourceVersion: serialized.sourceVersion ?? version };
    }));
    const stored = await this.serialize({
      ...checkpoint, channel_values: inline, _aster_channel_refs: Object.fromEntries(references),
    });
    return { ...stored, blobs: candidates.filter(blob => blob !== null) };
  }

  private async serializeChannel(threadId: string, namespace: string, channel: string, value: unknown, version?: string) {
    const [type, bytes] = await this.serde.dumpsTyped(value);
    this.validateDecodeSize(bytes.byteLength);
    const hash = createHash("sha256").update(type).update(bytes).digest("hex");
    const known = this.channelContent.get(threadId)?.get(JSON.stringify([namespace, channel]));
    if (known?.hash === hash) {
      return { type: CHECKPOINT_CHANNEL_REFERENCE_TYPE, value: Buffer.from(known.version), hash, sourceVersion: known.version };
    }
    const stored = await this.compressSerialized(type, bytes);
    return { ...stored, hash, sourceVersion: version };
  }

  private validateDecodeSize(bytes: number): void {
    if (this.maxDecodedBytes !== undefined && bytes > this.maxDecodedBytes) {
      throw new Error("Checkpoint value exceeds the Worker codec byte budget.");
    }
  }

  private async deserialize({ type, value }: CheckpointBytes): Promise<unknown> {
    this.validateDecodeSize(value.byteLength);
    if (type.startsWith(COMPRESSED_TYPE_PREFIX)) {
      const bytes = this.maxDecodedBytes === undefined
        ? await decompress(value)
        : await decompress(value, { maxOutputLength: this.maxDecodedBytes });
      return this.serde.loadsTyped(type.slice(COMPRESSED_TYPE_PREFIX.length),
        new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    }
    return this.serde.loadsTyped(type, value);
  }
}
