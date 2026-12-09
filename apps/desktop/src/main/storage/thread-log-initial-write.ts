import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { mkdir, open, rm } from "node:fs/promises";
import path from "node:path";
import { threadLogSourceSignature, type ThreadLogSourceSignature } from "./thread-log-contracts.js";

const STAGING_PREFIX = ".thread-log-creation-";
const STAGING_PATTERN = /^\.thread-log-creation-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.pending$/iu;

export function cleanAbandonedThreadLogCreation(root: string, fileName: string): boolean {
  if (!STAGING_PATTERN.test(fileName)) return false;
  try { rmSync(path.join(root, fileName), { force: true }); } catch { /* An abandoned draft is not a canonical log. */ }
  return true;
}

/** Initial records have no competing visible reader/writer before publication. */
export async function publishInitialThreadLog<T>(
  id: string,
  destination: string,
  bytes: string,
  validate: () => void,
  project: (source: ThreadLogSourceSignature) => T,
): Promise<T> {
  const directory = path.dirname(destination);
  const staging = path.join(path.dirname(directory), STAGING_PREFIX + id + ".pending");
  let ownsStaging = false;
  let published = false;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Create exclusively before cleanup can claim this path. A later failure
  // during write/flush cannot remove a different invocation's staging file.
  try {
    const writer = await open(staging, "wx", 0o600);
    ownsStaging = true;
    try {
      await writer.writeFile(bytes, { encoding: "utf8" });
      await writer.sync();
    } finally { await writer.close(); }
    validate();
    if (existsSync(destination)) throw new Error("The Conversation journal already exists.");
    // Same-volume rename is the final publication. Keep this one operation
    // and SQLite projection in the same turn as validation, so a concurrent
    // project deletion cannot leave a recoverable log for a missing owner.
    renameSync(staging, destination);
    published = true;
    return project(threadLogSourceSignature(statSync(destination)));
  } finally {
    if (ownsStaging && !published) await rm(staging, { force: true }).catch(() => undefined);
  }
}
