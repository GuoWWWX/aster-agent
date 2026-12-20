import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import type { SystemEditor } from "@agent/protocol";

export type DetectedSystemEditor = SystemEditor & {
  command: string;
  mode: "goto" | "colon" | "notepadpp" | "mac-open" | "plain";
  macAppPath?: string;
};

type EditorProbeSpec = {
  id: string;
  name: string;
  mode: DetectedSystemEditor["mode"];
  paths: readonly string[];
  pathExecutables?: readonly string[];
};

const CACHE_TTL_MS = 60_000;
let cachedEditors: { expiresAt: number; value: DetectedSystemEditor[] } | null = null;
let inflightDetect: Promise<DetectedSystemEditor[]> | null = null;

function buildProbeSpecs(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): EditorProbeSpec[] {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? "";
    const programFiles = env.ProgramFiles ?? "C:\\Program Files";
    const programFilesX86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const systemRoot = env.SystemRoot ?? "C:\\Windows";
    return [
      {
        id: "vscode",
        name: "VS Code",
        mode: "goto",
        paths: [
          localAppData ? path.join(localAppData, "Programs", "Microsoft VS Code", "Code.exe") : "",
          path.join(programFiles, "Microsoft VS Code", "Code.exe"),
          path.join(programFilesX86, "Microsoft VS Code", "Code.exe"),
        ],
        pathExecutables: ["Code.exe"],
      },
      {
        id: "cursor",
        name: "Cursor",
        mode: "goto",
        paths: [
          localAppData ? path.join(localAppData, "Programs", "cursor", "Cursor.exe") : "",
          localAppData ? path.join(localAppData, "Programs", "Cursor", "Cursor.exe") : "",
          path.join(programFiles, "Cursor", "Cursor.exe"),
        ],
        pathExecutables: ["Cursor.exe"],
      },
      {
        id: "windsurf",
        name: "Windsurf",
        mode: "goto",
        paths: [
          localAppData ? path.join(localAppData, "Programs", "Windsurf", "Windsurf.exe") : "",
          path.join(programFiles, "Windsurf", "Windsurf.exe"),
        ],
        pathExecutables: ["Windsurf.exe"],
      },
      {
        id: "trae",
        name: "Trae",
        mode: "goto",
        paths: [
          localAppData ? path.join(localAppData, "Programs", "Trae", "Trae.exe") : "",
          path.join(programFiles, "Trae", "Trae.exe"),
        ],
        pathExecutables: ["Trae.exe"],
      },
      {
        id: "sublime",
        name: "Sublime Text",
        mode: "colon",
        paths: [
          path.join(programFiles, "Sublime Text", "sublime_text.exe"),
          path.join(programFiles, "Sublime Text 3", "sublime_text.exe"),
        ],
        pathExecutables: ["sublime_text.exe"],
      },
      {
        id: "notepadpp",
        name: "Notepad++",
        mode: "notepadpp",
        paths: [
          path.join(programFiles, "Notepad++", "notepad++.exe"),
          path.join(programFilesX86, "Notepad++", "notepad++.exe"),
        ],
        pathExecutables: ["notepad++.exe"],
      },
      {
        id: "notepad",
        name: "记事本",
        mode: "plain",
        paths: [path.join(systemRoot, "System32", "notepad.exe")],
      },
    ];
  }

  if (platform === "darwin") {
    return [
      {
        id: "vscode",
        name: "VS Code",
        mode: "goto",
        paths: ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"],
      },
      {
        id: "cursor",
        name: "Cursor",
        mode: "goto",
        paths: ["/Applications/Cursor.app/Contents/Resources/app/bin/cursor"],
      },
      {
        id: "windsurf",
        name: "Windsurf",
        mode: "goto",
        paths: ["/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf"],
      },
      {
        id: "sublime",
        name: "Sublime Text",
        mode: "colon",
        paths: ["/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl"],
      },
      {
        id: "textedit",
        name: "文本编辑",
        mode: "mac-open",
        paths: ["/System/Applications/TextEdit.app"],
      },
    ];
  }

  return [
    { id: "vscode", name: "VS Code", mode: "goto", paths: [], pathExecutables: ["code"] },
    { id: "cursor", name: "Cursor", mode: "goto", paths: [], pathExecutables: ["cursor"] },
    { id: "windsurf", name: "Windsurf", mode: "goto", paths: [], pathExecutables: ["windsurf"] },
    { id: "sublime", name: "Sublime Text", mode: "colon", paths: [], pathExecutables: ["subl"] },
    { id: "gedit", name: "Text Editor", mode: "plain", paths: [], pathExecutables: ["gedit", "kate"] },
  ];
}

async function fileExists(targetPath: string): Promise<boolean> {
  if (!targetPath) return false;
  try {
    await access(targetPath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function probeSystemEditors(options?: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (targetPath: string) => Promise<boolean>;
}): Promise<DetectedSystemEditor[]> {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const exists = options?.exists ?? fileExists;
  const pathDirs = (env.PATH ?? "")
    .split(platform === "win32" ? ";" : ":")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const specs = buildProbeSpecs(platform, env);

  const detected: DetectedSystemEditor[] = [];
  for (const spec of specs) {
    const candidates = [
      ...spec.paths.filter((item) => item.length > 0),
      ...(spec.pathExecutables ?? []).flatMap((exe) => pathDirs.map((dir) => path.join(dir, exe))),
    ];
    let matchedCommand: string | null = null;
    for (const candidate of candidates) {
      if (await exists(candidate)) {
        matchedCommand = candidate;
        break;
      }
    }
    if (matchedCommand === null) continue;
    detected.push(
      spec.mode === "mac-open"
        ? { id: spec.id, name: spec.name, command: "open", mode: "mac-open", macAppPath: matchedCommand }
        : { id: spec.id, name: spec.name, command: matchedCommand, mode: spec.mode },
    );
  }
  return detected;
}

export function clearSystemEditorsCache(): void {
  cachedEditors = null;
  inflightDetect = null;
}

export async function detectSystemEditors(): Promise<SystemEditor[]> {
  const editors = await resolveDetectedEditors();
  return editors.map(({ id, name }) => ({ id, name }));
}

async function resolveDetectedEditors(): Promise<DetectedSystemEditor[]> {
  const now = Date.now();
  if (cachedEditors !== null && cachedEditors.expiresAt > now) {
    return cachedEditors.value;
  }
  inflightDetect ??= probeSystemEditors().then((value) => {
    cachedEditors = { expiresAt: Date.now() + CACHE_TTL_MS, value };
    inflightDetect = null;
    return value;
  }).catch((error) => {
    inflightDetect = null;
    throw error;
  });
  return inflightDetect;
}

export function buildEditorLaunchArgs(
  editor: DetectedSystemEditor,
  filePath: string,
  line?: number,
): string[] {
  const validLine = line !== undefined && Number.isSafeInteger(line) && line > 0 ? line : undefined;
  switch (editor.mode) {
    case "goto":
      return validLine === undefined ? [filePath] : ["--goto", `${filePath}:${validLine}`];
    case "colon":
      return [validLine === undefined ? filePath : `${filePath}:${validLine}`];
    case "notepadpp":
      return validLine === undefined ? [filePath] : [`-n${validLine}`, filePath];
    case "mac-open":
      return ["-a", editor.macAppPath ?? editor.command, filePath];
    case "plain":
      return [filePath];
  }
}

export async function launchSystemEditor(
  editorId: string,
  filePath: string,
  line?: number,
  options?: {
    editors?: readonly DetectedSystemEditor[];
    spawnProcess?: (command: string, args: readonly string[]) => Promise<void>;
  },
): Promise<void> {
  const editors = options?.editors ?? await resolveDetectedEditors();
  const target = editors.find((item) => item.id === editorId);
  if (target === undefined) {
    throw new Error(`未检测到可用的系统编辑器：${editorId}`);
  }
  const args = buildEditorLaunchArgs(target, filePath, line);
  if (options?.spawnProcess !== undefined) {
    await options.spawnProcess(target.command, args);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(target.command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
