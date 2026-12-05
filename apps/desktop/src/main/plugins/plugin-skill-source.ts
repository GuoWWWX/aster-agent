import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { parseSkillMarkdown, type SkillConfiguration, type SkillDocument } from "@agent/protocol";
import { isPathInsideRoot } from "../security/workspace-path.js";

const IGNORED_DIRECTORIES = new Set([".git", "node_modules"]);
const MAX_PLUGIN_SKILLS = 300;
const MAX_SCANNED_DIRECTORIES = 2_000;
const MAX_SKILL_BYTES = 800_000;

export type PluginSkillDirectoryProvider = {
  listEnabledSkillDirectories(): readonly string[];
};

function pathKey(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved;
}

function nextUniqueId(name: string, usedIds: Set<string>): string {
  const base = name.slice(0, 80);
  let suffix = 1;
  let id = base;
  while (usedIds.has(id)) {
    suffix += 1;
    id = `${base.slice(0, Math.max(1, 80 - String(suffix).length - 1))}-${suffix}`;
  }
  usedIds.add(id);
  return id;
}

/** Discovers read-only Skills from enabled Plugin directories without polluting settings.jsonc. */
export class PluginSkillSource {
  private cached: {
    documentsByPath: Map<string, SkillDocument>;
    skills: SkillConfiguration[];
  } | null = null;

  public constructor(private readonly provider: PluginSkillDirectoryProvider) {}

  public invalidate(): void {
    this.cached = null;
  }

  public listSkills(): readonly SkillConfiguration[] {
    return this.ensureScanned().skills;
  }

  public readSkillDocument(entryPath: string): SkillDocument | null {
    return this.ensureScanned().documentsByPath.get(pathKey(entryPath)) ?? null;
  }

  private ensureScanned(): {
    documentsByPath: Map<string, SkillDocument>;
    skills: SkillConfiguration[];
  } {
    if (this.cached !== null) return this.cached;
    const documentsByPath = new Map<string, SkillDocument>();
    const skills: SkillConfiguration[] = [];
    const usedIds = new Set<string>();

    for (const rootDirectory of this.provider.listEnabledSkillDirectories()) {
      for (const document of this.scanSkillDirectory(rootDirectory)) {
        const key = pathKey(document.entryPath);
        if (documentsByPath.has(key)) continue;
        documentsByPath.set(key, document);
        skills.push({
          description: document.metadata.description,
          enabled: true,
          entryPath: document.entryPath,
          id: nextUniqueId(document.metadata.name, usedIds),
          mcpDependencies: [],
          name: document.metadata.name,
          scope: "user",
          version: "",
        });
        if (skills.length >= MAX_PLUGIN_SKILLS) break;
      }
      if (skills.length >= MAX_PLUGIN_SKILLS) break;
    }

    this.cached = { documentsByPath, skills };
    return this.cached;
  }

  private scanSkillDirectory(directoryPath: string): SkillDocument[] {
    if (!existsSync(directoryPath) || lstatSync(directoryPath).isSymbolicLink()) return [];
    const canonicalRoot = path.resolve(realpathSync(directoryPath));
    const found: SkillDocument[] = [];
    const pending = [canonicalRoot];
    let scannedCount = 0;

    while (pending.length > 0 && found.length < MAX_PLUGIN_SKILLS) {
      const current = pending.pop();
      if (current === undefined) continue;
      scannedCount += 1;
      if (scannedCount > MAX_SCANNED_DIRECTORIES) break;
      const entries = readdirSync(current, { withFileTypes: true })
        .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const entryPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (!IGNORED_DIRECTORIES.has(entry.name)) pending.push(entryPath);
          continue;
        }
        if (!entry.isFile() || entry.name.toUpperCase() !== "SKILL.MD") continue;
        const canonicalEntry = path.resolve(realpathSync(entryPath));
        if (!isPathInsideRoot(canonicalRoot, canonicalEntry)) continue;
        try {
          const stats = lstatSync(canonicalEntry);
          if (stats.size > MAX_SKILL_BYTES) continue;
          const content = readFileSync(canonicalEntry, "utf8");
          const { metadata } = parseSkillMarkdown(content);
          if (metadata.name !== path.basename(path.dirname(canonicalEntry))) continue;
          found.push({
            content,
            entryPath: canonicalEntry,
            metadata,
          });
        } catch {
          // Malformed or headerless SKILL.md files are skipped cleanly without blocking others.
        }
      }
    }
    return found;
  }
}
