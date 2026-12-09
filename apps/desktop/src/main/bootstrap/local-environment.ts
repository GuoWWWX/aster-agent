import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import {
  APPLICATION_HOME_ENVIRONMENT_VARIABLE,
  LEGACY_APPLICATION_HOME_ENVIRONMENT_VARIABLE,
} from "@agent/protocol";

export function parseLocalEnvironmentFile(contents: string): Map<string, string> {
  const entries = new Map<string, string>();
  const names = new Set([
    "AGENT_MODEL_BASE_URL",
    "AGENT_MODEL_API_KEY",
    "AGENT_MODEL_ID",
    "ASTER_CONTROL_ENABLED",
    LEGACY_APPLICATION_HOME_ENVIRONMENT_VARIABLE,
    APPLICATION_HOME_ENVIRONMENT_VARIABLE,
  ]);

  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/,
    );
    if (match === null || !names.has(match[1] ?? "")) continue;
    const name = match[1];
    if (name === undefined) continue;
    let value = match[2] ?? "";
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    entries.set(name, value);
  }

  return entries;
}

export function findLocalEnvironmentFile(): string | undefined {
  const candidates = new Set<string>();
  for (const startingDirectory of [process.cwd(), app.getAppPath()]) {
    let directory = path.resolve(startingDirectory);
    for (let depth = 0; depth < 3; depth += 1) {
      candidates.add(path.join(directory, ".env.local"));
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  return [...candidates].find((candidate) => existsSync(candidate));
}

export function loadLocalEnvironment(): void {
  const environmentPath = findLocalEnvironmentFile();
  if (environmentPath === undefined) return;

  for (const [name, value] of parseLocalEnvironmentFile(
    readFileSync(environmentPath, "utf8"),
  )) {
    if (process.env[name] === undefined) process.env[name] = value;
  }
}
