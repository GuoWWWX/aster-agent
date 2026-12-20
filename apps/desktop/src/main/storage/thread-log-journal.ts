import { setImmediate } from "node:timers/promises";
import { inMainStage } from "../diagnostics/main-thread-monitor.js";
import type { ThreadLogEvent, ThreadLogEventInput, ThreadLogSourceSignature } from "./thread-log-contracts.js";

const MAX_AWAITABLE_COMMANDS = 128;
export type SynchronousJournalCommand<T> = () => T & (T extends PromiseLike<unknown> ? never : unknown);

type InitialPublication<T> = (event: ThreadLogEvent, source: ThreadLogSourceSignature) => T;

type JournalStorage = {
  initializeLayout: () => void;
  prepareAppend: (id: string) => Promise<void>;
  append: (id: string, input: ThreadLogEventInput) => ThreadLogEvent;
  appendIfMissing: (id: string, input: ThreadLogEventInput, uniquePayloadField: string) => ThreadLogEvent | null;
  publishNew: <T>(id: string, payload: ThreadLogEventInput["payload"], validate: () => void, project: InitialPublication<T>) => Promise<T>;
  deleteConversations: (ids: readonly string[]) => Promise<void>;
  quarantine: (id: string) => string | null;
  repairInterruptedTail: (descriptor: number, completeBytes: number) => void;
};

/**
 * Owns all mutations for one conversation-log root. Existing logs append and
 * project in the same Main turn; it deliberately has no "async append" escape
 * hatch. Initial publication and removal hold their IDs while file I/O yields.
 */
export class ThreadLogJournal {
  readonly #pending = new Map<string, "creation" | "deletion">();
  readonly #commandsByOwner = new Map<string, Promise<void>>();
  #dispatchTail: Promise<void> = Promise.resolve();
  #acceptedCommands = 0;
  #acceptingCommands = true;
  readonly #storage: JournalStorage;
  readonly #readOnly: boolean;

  public constructor(storage: JournalStorage, readOnly: boolean) {
    this.#storage = storage;
    this.#readOnly = readOnly;
    if (!readOnly) storage.initializeLayout();
  }

  /**
   * Admit a command without reserving any journal sequence or opening SQLite.
   * The callback still prepares, appends and projects synchronously in one Main
   * turn. A waiter must not hold this queue over model/tool or filesystem awaits.
   */
  public async enqueueCommand<T>(ids: readonly string[], execute: SynchronousJournalCommand<T>): Promise<T> {
    if (!this.#acceptingCommands) throw new Error("Conversation journal commands have stopped.");
    if (ids.length === 0) throw new Error("Conversation journal command has no owner.");
    if (this.#acceptedCommands >= MAX_AWAITABLE_COMMANDS) throw new Error("Conversation journal command queue is full.");
    const targets = [...new Set(ids)];
    for (const id of targets) this.#assertAvailable(id, "admit a journal command");
    this.#acceptedCommands += 1;
    // Only overlapping commands wait for a cold history scan. Reserve no
    // sequence or SQLite state until the synchronous commit actually runs.
    const keys = new Set(targets.map(id => this.#key(id)));
    const predecessors = Array.from(keys, key => this.#commandsByOwner.get(key)).filter(p => p !== undefined);
    const task = Promise.all(predecessors).then(async () => {
      for (const id of targets) await this.#storage.prepareAppend(id);
      // Give IPC and timers a turn between ready commits, even across owners.
      const dispatch = this.#dispatchTail.then(() => setImmediate()).then(() => {
        for (const id of targets) this.#assertAvailable(id, "execute a journal command");
        return inMainStage("journal", execute);
      });
      this.#dispatchTail = dispatch.then(() => undefined, () => undefined);
      return await dispatch;
    });
    const complete = (): void => {
      this.#acceptedCommands -= 1;
      for (const key of keys) {
        if (this.#commandsByOwner.get(key) === settled) this.#commandsByOwner.delete(key);
      }
    };
    const settled = task.then(complete, complete);
    for (const key of keys) this.#commandsByOwner.set(key, settled);
    return await task;
  }

  /** Stop admitting UI commands, not the synchronous writes used by Runtime shutdown. */
  public async stopCommandAdmission(): Promise<void> {
    this.#acceptingCommands = false;
    await Promise.all(this.#commandsByOwner.values());
  }

  public append(id: string, input: ThreadLogEventInput): ThreadLogEvent {
    this.#assertAvailable(id, "append events");
    return this.#storage.append(id, input);
  }

  public appendIfMissing(id: string, input: ThreadLogEventInput, uniquePayloadField: string): ThreadLogEvent | null {
    this.#assertAvailable(id, "append events");
    return this.#storage.appendIfMissing(id, input, uniquePayloadField);
  }

  public record<T>(id: string, input: ThreadLogEventInput, project: (event: ThreadLogEvent) => T): T {
    return inMainStage("journal", () => project(this.append(id, input)));
  }

  public recordIfMissing<T>(id: string, input: ThreadLogEventInput, uniquePayloadField: string, project: (event: ThreadLogEvent) => T): T | null {
    return inMainStage("journal", () => {
      const event = this.appendIfMissing(id, input, uniquePayloadField);
      return event === null ? null : project(event);
    });
  }

  public async publishNewConversation<T>(id: string, payload: ThreadLogEventInput["payload"], validate: () => void, project: InitialPublication<T>): Promise<T> {
    this.#assertAvailable(id, "create conversations");
    const key = this.#key(id);
    this.#pending.set(key, "creation");
    try { return await this.#storage.publishNew(id, payload, validate, project); }
    finally { this.#pending.delete(key); }
  }

  public async deleteConversations(ids: readonly string[]): Promise<void> {
    this.#assertWritable("delete conversations");
    // Reserve every requested ID before removing any canonical file; this
    // also covers a same-ID caller that arrives while unlink/rmdir yields.
    const targets = [...ids];
    const keys = new Set<string>();
    for (const id of targets) {
      this.#assertAvailable(id, "delete conversations");
      keys.add(this.#key(id));
    }
    for (const key of keys) this.#pending.set(key, "deletion");
    try { await this.#storage.deleteConversations(targets); }
    finally { for (const key of keys) this.#pending.delete(key); }
  }

  public quarantine(id: string): string | null {
    this.#assertAvailable(id, "quarantine conversations");
    return this.#storage.quarantine(id);
  }

  public repairInterruptedTail(id: string, descriptor: number, completeBytes: number): void {
    this.#assertAvailable(id, "repair interrupted events");
    this.#storage.repairInterruptedTail(descriptor, completeBytes);
  }

  #assertAvailable(id: string, operation: string): void {
    this.#assertWritable(operation);
    const pending = this.#pending.get(this.#key(id));
    if (pending !== undefined) throw new Error("Conversation journal " + pending + " is pending.");
  }

  #assertWritable(operation: string): void {
    if (this.#readOnly) throw new Error("Read-only ThreadLog cannot " + operation + ".");
  }

  #key(id: string): string {
    // On Windows two case spellings may resolve to the same log path.
    return id.toLowerCase();
  }
}
