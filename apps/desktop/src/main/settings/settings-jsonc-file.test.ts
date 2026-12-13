import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DEFAULT_APPLICATION_SETTINGS } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "jsonc-parser";
import { z } from "zod";

import { ApplicationSettingsStore } from "./application-settings-store.js";
import { SettingsJsoncFile, withSettingsSnapshot } from "./settings-jsonc-file.js";

vi.mock("jsonc-parser", { spy: true });

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { force: true, recursive: true })
  ));
});

describe("SettingsJsoncFile", () => {
  it("preserves comments and unrelated sections when updating one value", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-settings-jsonc-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "settings.jsonc");
    await writeFile(configurationPath, `{
  // 用户备注必须保留。
  "version": 1,
  "custom": { "keep": true },
}
`, "utf8");
    const settings = new SettingsJsoncFile(configurationPath);

    settings.write("terminal", z.object({ shell: z.string() }), { shell: "pwsh" });

    const content = await readFile(configurationPath, "utf8");
    expect(content).toContain("// 用户备注必须保留。");
    expect(settings.readValue("custom")).toEqual({ keep: true });
    expect(settings.readValue("terminal")).toEqual({ shell: "pwsh" });
  });

  it("stores application settings in the documented root sections", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-settings-sections-"));
    temporaryDirectories.push(directory);
    const settings = new SettingsJsoncFile(path.join(directory, "settings.jsonc"));
    const store = new ApplicationSettingsStore(settings);

    store.ensureFile();
    const changed = {
      ...DEFAULT_APPLICATION_SETTINGS,
      appearance: { ...DEFAULT_APPLICATION_SETTINGS.appearance, themeMode: "dark" as const },
    };
    store.saveConfiguration(changed);

    expect(store.getConfiguration()).toEqual(changed);
    expect(settings.readValue("appearance")).toEqual(changed.appearance);
    expect(settings.readValue("agents")).toEqual(changed.agentDirectory.agents);
    expect(settings.readValue("agentDirectory")).toBeUndefined();
  });

  it("parses unchanged settings once but notices same-size external edits, invalid files and deletion", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-settings-live-"));
    temporaryDirectories.push(directory);
    const file = path.join(directory, "settings.jsonc");
    const settings = new SettingsJsoncFile(file);
    const original = '{"version":1,"policy":{"mode":"ask"}}';
    writeFileSync(file, original);
    vi.mocked(parse).mockClear();
    settings.read("policy", { parse: value => Object.assign(value as object, { mode: "changed" }) }, { mode: "ask" });
    expect(settings.readValue("policy")).toEqual({ mode: "ask" });
    expect(settings.has("policy")).toBe(true);
    expect(parse).toHaveBeenCalledOnce();
    writeFileSync(file, original.replace("ask", "off"));
    expect(settings.readValue("policy")).toEqual({ mode: "off" });
    writeFileSync(file, "{broken");
    expect(() => settings.readValue("policy")).toThrow();
    await rm(file);
    expect(settings.has("policy")).toBe(false);
  });

  it("scopes repeated plugin reads to one synchronous lookup and invalidates on writes", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-settings-snapshot-"));
    temporaryDirectories.push(directory);
    const file = path.join(directory, "settings.jsonc");
    const settings = new SettingsJsoncFile(file);
    const second = new SettingsJsoncFile(file);
    const schema = z.object({ enabled: z.boolean() });
    settings.write("plugin", schema, { enabled: true });
    withSettingsSnapshot(() => {
      expect(settings.has("plugin")).toBe(true);
      settings.read("plugin", { parse: value => {
        if (value && typeof value === "object") Object.assign(value, { enabled: false });
        return schema.parse(value);
      } }, { enabled: false });
      writeFileSync(file, '{ "version": 1, "plugin": { "enabled": false } }', "utf8");
      expect(second.readValue("plugin")).toEqual({ enabled: false });
      expect(withSettingsSnapshot(() => settings.readValue("plugin"))).toEqual({ enabled: true });
      second.write("plugin", schema, { enabled: false });
      expect(settings.readValue("plugin")).toEqual({ enabled: false });
    });
    expect(() => withSettingsSnapshot(() => {
      settings.has("plugin");
      throw new Error("failed discovery");
    })).toThrow("failed discovery");
    await writeFile(file, '{ "version": 1, "plugin": { "enabled": true } }', "utf8");
    expect(withSettingsSnapshot(() => settings.readValue("plugin"))).toEqual({ enabled: true });
  });

  it("rejects malformed JSONC without replacing the source file", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-settings-invalid-"));
    temporaryDirectories.push(directory);
    const configurationPath = path.join(directory, "settings.jsonc");
    const invalid = '{ "version": 1, "terminal": ';
    await writeFile(configurationPath, invalid, "utf8");
    const settings = new SettingsJsoncFile(configurationPath);

    expect(() => settings.readValue("terminal")).toThrow("Unable to parse settings");
    await expect(readFile(configurationPath, "utf8")).resolves.toBe(invalid);
  });
});
