import { readdir } from "node:fs/promises";
import path from "node:path";

type WindowsShortcut = { target: string; args?: string | undefined };
type LaunchEntry = { executablePath: string; shortcut?: string };

export function applicationName(value: string): string {
  return value.trim().replace(/\.exe$/iu, "").toLowerCase();
}

// Enumerate local, named launchers only. Never run a shortcut, copy its arguments,
// or treat search text as a file path. The permissions service resolves the target.
export async function findApplicationShortcuts(
  query: string,
  roots: readonly string[],
  readShortcut: (file: string) => WindowsShortcut,
  signal: AbortSignal,
): Promise<LaunchEntry[]> {
  const key = applicationName(query);
  if (!key || /[\\/:*?"<>|\p{Cc}]/u.test(key)) return [];
  const queue = roots.filter((root) => /^[a-z]:\\/iu.test(root)).map((root) => ({ root, depth: 0 }));
  const matches = new Map<string, LaunchEntry>();
  let remaining = 100;
  for (let i = 0; i < queue.length && remaining > 0 && matches.size < 24; i++) {
    signal.throwIfAborted();
    const dir = queue[i]!;
    const files = await readdir(dir.root, { withFileTypes: true }).catch(() => []);
    for (const file of files) {
      signal.throwIfAborted();
      if (file.isDirectory() && (dir.depth > 0 || path.basename(dir.root).toLowerCase() === "programs") && dir.depth < 4 && queue.length < 384) {
        queue.push({ root: path.join(dir.root, file.name), depth: dir.depth + 1 });
        continue;
      }
      if (!file.isFile() || !/\.lnk$/iu.test(file.name)) continue;
      const shortcut = file.name.slice(0, -4);
      if (!shortcut.toLowerCase().includes(key) || /卸载|卸除|uninstall|remove|updater/iu.test(shortcut)) continue;
      if (remaining-- <= 0 || matches.size >= 24) break;
      try {
        const { target, args } = readShortcut(path.join(dir.root, file.name));
        if (args?.trim() || !/^[a-z]:\\[^":\r\n]+\.exe$/iu.test(target)) continue;
        const name = path.win32.basename(target);
        if (/^(?:unins\w*|uninstall\w*|update\w*|cmd|powershell|pwsh|wscript|cscript|mshta|rundll32)\.exe$/iu.test(name)) continue;
        matches.set(target.toLowerCase(), { executablePath: target, shortcut });
      } catch { /* Ignore stale or unreadable shortcuts. */ }
    }
  }
  return [...matches.values()];
}

async function installedLaunchers(query: string, signal: AbortSignal): Promise<LaunchEntry[]> {
  if (!process.versions.electron) return [];
  const { app, shell } = await import("electron");
  const roots = [app.getPath("desktop")];
  for (const base of [process.env.APPDATA, process.env.ProgramData]) {
    if (base) roots.push(path.join(base, "Microsoft", "Windows", "Start Menu", "Programs"));
  }
  if (process.env.PUBLIC) roots.push(path.join(process.env.PUBLIC, "Desktop"));
  return findApplicationShortcuts(query, roots, (file) => shell.readShortcutLink(file), signal);
}

type ApplicationInventory = {
  runningApps: string[];
  registeredApps: string[];
  windows: { executablePath: string }[];
};

export async function discoverLaunchEntries(metadata: ApplicationInventory, name: string, signal: AbortSignal) {
  const baseName = (file: string) => applicationName(path.win32.basename(file));
  const matches = (file: string) => baseName(file).includes(name);
  const running = new Set(metadata.runningApps.map((file) => file.toLowerCase()));
  const found = new Map<string, LaunchEntry>();
  for (const executablePath of [...metadata.runningApps, ...metadata.registeredApps]) {
    if (!/^[a-z]:\\[^":\r\n\0]+\.exe$/iu.test(executablePath) || !matches(executablePath)) continue;
    found.set(executablePath.toLowerCase(), { executablePath });
  }
  if (name && ![...found.values(), ...metadata.windows].some((entry) => baseName(entry.executablePath) === name)) {
    for (const entry of await installedLaunchers(name, signal)) found.set(entry.executablePath.toLowerCase(), entry);
  }
  return { matches, candidates: found.values(), running };
}
