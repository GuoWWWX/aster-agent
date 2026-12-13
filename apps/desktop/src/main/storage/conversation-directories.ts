import { existsSync, lstatSync, readdirSync } from "node:fs";
import { rmdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ConversationSummary } from "@agent/protocol";

const conversationId = z.string().uuid();

/** Only child locations need an index. Rebuild it from directory names, never message bodies. */
export class ConversationDirectories {
  private readonly nested = new Map<string, string>();
  private indexed = false;

  public constructor(public readonly root: string) {}

  public resolve(id: string): string {
    const flat = path.join(this.root, conversationId.parse(id));
    // Read workers already receive the owning container. Avoid scanning its siblings.
    if (!this.indexed && !existsSync(flat)) this.index();
    return this.nested.get(id) ?? flat;
  }

  public list(): string[] {
    this.index();
    if (!existsSync(this.root)) return [];
    const roots = readdirSync(this.root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && conversationId.safeParse(entry.name).success)
      .map(entry => entry.name);
    return [...roots, ...this.nested.keys()];
  }

  public place(conversation: ConversationSummary): void {
    const { id, parentConversationId: parent, threadKind } = conversation;
    if (parent === null || conversation.teamId !== null || conversation.teamWorkItemId !== null
      || conversation.coordinationTeamInstanceId !== undefined || (threadKind !== "agent" && threadKind !== "subagent")) return;
    this.index();
    // Existing directories can also contain attachments shared with another fork.
    if (this.nested.has(id) || existsSync(this.resolve(id))) return;
    const owner = this.resolve(parent);
    const container = path.join(owner, threadKind === "subagent" ? "subagents" : "children");
    const destination = path.join(container, id);
    for (const directory of [owner, container, destination]) {
      const stat = lstatSync(directory, { throwIfNoEntry: false });
      if (stat !== undefined && !stat.isDirectory()) throw new Error("Invalid conversation directory.");
    }
    this.nested.set(id, destination);
  }

  private index(): void {
    if (this.indexed) return;
    const seen = new Set<string>();
    const visit = (container: string) => {
      for (const entry of readdirSync(container, { withFileTypes: true })) {
        if (!entry.isDirectory() || !conversationId.safeParse(entry.name).success) continue;
        if (seen.has(entry.name)) throw new Error(`Duplicate conversation directory: ${entry.name}`);
        seen.add(entry.name);
        const directory = path.join(container, entry.name);
        if (container !== this.root) this.nested.set(entry.name, directory);
        for (const group of readdirSync(directory, { withFileTypes: true })) {
          if (group.isDirectory() && (group.name === "children" || group.name === "subagents")) {
            visit(path.join(directory, group.name));
          }
        }
      }
    };
    if (existsSync(this.root)) visit(this.root);
    this.indexed = true;
  }

  public async removeIfEmpty(id: string): Promise<void> {
    const directory = this.resolve(id);
    await removeEmptyDirectory(directory);
    if (this.nested.has(id)) {
      await removeEmptyDirectory(path.dirname(directory));
      if (!existsSync(directory)) this.nested.delete(id);
    }
  }
}

async function removeEmptyDirectory(directory: string): Promise<void> {
  try {
    await rmdir(directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
  }
}
