import {
  integrationConfigurationSchema,
  isRecord,
  type IntegrationConfiguration,
} from "@agent/protocol";
import {
  readJsonConfiguration,
  writeJsonConfiguration,
} from "@agent/core";
import { existsSync } from "node:fs";
import { SettingsJsoncFile } from "./settings-jsonc-file.js";

const EMPTY_CONFIGURATION: IntegrationConfiguration = {
  mcpServers: [],
  skillDirectories: [],
  skills: [],
  version: 1,
};

function normalizeIntegrationConfigurationInput(value: unknown): Record<string, unknown> {
  const base: Record<string, unknown> = isRecord(value) ? { ...value } : {};
  if (Array.isArray(base.mcpServers)) {
    base.mcpServers = base.mcpServers.map((entry: unknown) => {
      if (!isRecord(entry)) return entry;
      return {
        args: [],
        command: null,
        enabled: true,
        env: {},
        headers: {},
        scope: "user",
        url: null,
        ...entry,
      };
    });
  }
  return { ...base, version: 1 };
}

export class IntegrationConfigurationStore {
  private readonly listeners = new Set<() => void>();

  public constructor(
    private readonly configuration: string | SettingsJsoncFile,
    private readonly legacyConfigurationPath?: string,
  ) {}

  public onChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getConfiguration(): IntegrationConfiguration {
    if (this.configuration instanceof SettingsJsoncFile) {
      if (
        !this.configuration.has("integrations")
        && this.legacyConfigurationPath !== undefined
        && existsSync(this.legacyConfigurationPath)
      ) {
        this.saveConfiguration(readJsonConfiguration(
          this.legacyConfigurationPath,
          integrationConfigurationSchema,
          EMPTY_CONFIGURATION,
        ));
      }
      const value = this.configuration.readValue("integrations");
      return value === undefined
        ? structuredClone(EMPTY_CONFIGURATION)
        : integrationConfigurationSchema.parse(normalizeIntegrationConfigurationInput(value));
    }
    return readJsonConfiguration(
      this.configuration,
      integrationConfigurationSchema,
      EMPTY_CONFIGURATION,
    );
  }

  public saveConfiguration(input: IntegrationConfiguration): IntegrationConfiguration {
    const parsed = integrationConfigurationSchema.parse(input);
    const previous = this.configuration instanceof SettingsJsoncFile && !this.configuration.has("integrations")
      ? EMPTY_CONFIGURATION : this.getConfiguration();
    for (const skill of previous.skills.filter(skill => skill.origin === "system")) {
      const next = parsed.skills.find(candidate => candidate.id === skill.id);
      if (next === undefined || JSON.stringify({ ...next, enabled: false }) !== JSON.stringify({ ...skill, enabled: false })) {
        throw new Error("系统 Skill 只读，只能启用或停用，不能修改或移除配置。");
      }
    }
    if (this.configuration instanceof SettingsJsoncFile) {
      const stored = Object.fromEntries(
        Object.entries(parsed).filter(([key]) => key !== "version"),
      );
      this.configuration.writeValues([{ key: "integrations", value: stored }]);
      for (const listener of this.listeners) listener();
      return structuredClone(parsed);
    }
    const saved = writeJsonConfiguration(this.configuration, integrationConfigurationSchema, parsed);
    for (const listener of this.listeners) listener();
    return saved;
  }
}
