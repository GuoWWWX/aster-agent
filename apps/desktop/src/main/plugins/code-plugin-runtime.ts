import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  PluginConfigValues,
  PluginRuntimeToolSummary,
  PluginTrustTier,
} from "@agent/protocol";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";

export type ExternalCodeToolImage = {
  readonly data: string;
  readonly mimeType: string;
  readonly name?: string;
};

export type ExternalCodeToolReturn =
  | string
  | Record<string, unknown>
  | {
      readonly content: string | Record<string, unknown>;
      readonly images?: readonly ExternalCodeToolImage[];
      readonly isError?: boolean;
    };

export type ExternalCodeToolExecContext = {
  readonly conversationId: string;
  readonly projectId?: string;
  readonly signal: AbortSignal;
  readonly workspaceRoot: string | null;
};

export type ExternalCodeToolPermissionCategory = "read" | "write" | "exec" | "network";

export type ExternalCodeToolSpec = {
  readonly description: string;
  execute(
    args: Record<string, unknown>,
    context: ExternalCodeToolExecContext,
  ): Promise<ExternalCodeToolReturn> | ExternalCodeToolReturn;
  readonly executionPolicy?: ToolExecutionPolicy;
  readonly name: string;
  readonly parameters?: Record<string, unknown>;
  readonly permissionCategory?: ExternalCodeToolPermissionCategory;
  readonly requiredSkill?: string;
};

export type ExternalCodePluginContext = {
  disposeConversation(handler: (conversationId: string) => Promise<void> | void): void;
  getConfig(): Readonly<PluginConfigValues>;
  onRunFinished(
    handler: (context: { conversationId: string; workspaceRoot: string | null }) => Promise<void> | void,
  ): void;
  readonly pluginId: string;
  readonly pluginRootPath: string;
  registerTool(spec: ExternalCodeToolSpec): void;
  setPromptSummary(builder: () => string | null): void;
};

export type EnabledCodePluginSpec = {
  readonly config: PluginConfigValues;
  readonly contentHash: string;
  readonly mainPath: string;
  readonly name: string;
  readonly pluginId: string;
  readonly rootPath: string;
  readonly trustTier: PluginTrustTier;
};

export type EnabledCodePluginProvider = {
  listEnabledCodePlugins(): readonly EnabledCodePluginSpec[];
};

export type RegisteredCodeTool = {
  readonly executionPolicy?: ToolExecutionPolicy;
  readonly localName: string;
  readonly parameters?: Record<string, unknown>;
  readonly permissionCategory: ExternalCodeToolPermissionCategory;
  readonly pluginId: string;
  readonly pluginName: string;
  readonly qualifiedName: string;
  readonly requiredSkill?: string;
  readonly description: string;
  execute(
    args: Record<string, unknown>,
    context: ExternalCodeToolExecContext,
  ): Promise<ExternalCodeToolReturn>;
};

export type CodePluginStatus = {
  readonly error?: string;
  readonly tools: readonly PluginRuntimeToolSummary[];
};

type PluginModuleShape = {
  activate?: (context: ExternalCodePluginContext) => unknown;
  default?: unknown;
};

type LoadedCodePlugin = {
  readonly disposeCallbacks: (() => Promise<void> | void)[];
  readonly disposeConversationHandlers: ((conversationId: string) => Promise<void> | void)[];
  readonly onRunFinishedHandlers: ((context: { conversationId: string; workspaceRoot: string | null }) => Promise<void> | void)[];
  readonly pluginId: string;
  readonly promptSummaries: (() => string | null)[];
  readonly signature: string;
  readonly tools: RegisteredCodeTool[];
};

function sanitizeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/gu, "_").replace(/^_+|_+$/gu, "");
  return cleaned.length > 0 ? cleaned : "item";
}

function buildQualifiedToolName(pluginId: string, toolName: string, usedNames: Set<string>): string {
  const raw = `plugin__${sanitizeSegment(pluginId)}__${sanitizeSegment(toolName)}`;
  let candidate = raw;
  if (candidate.length > 64) {
    const suffix = createHash("sha256").update(raw).digest("hex").slice(0, 6);
    candidate = `${raw.slice(0, 57)}_${suffix}`;
  }
  if (!usedNames.has(candidate)) {
    usedNames.add(candidate);
    return candidate;
  }
  for (let index = 2; index < 100; index += 1) {
    const indexed = `${candidate.slice(0, 60)}_${index}`;
    if (!usedNames.has(indexed)) {
      usedNames.add(indexed);
      return indexed;
    }
  }
  return candidate;
}

function pluginSignature(spec: EnabledCodePluginSpec): string {
  return JSON.stringify({
    config: spec.config,
    contentHash: spec.contentHash,
    mainPath: spec.mainPath,
  });
}

function describePluginError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function importPluginModule(mainPath: string, cacheKey: string): Promise<PluginModuleShape> {
  if (path.extname(mainPath).toLowerCase() === ".cjs") {
    const localRequire = createRequire(mainPath);
    delete localRequire.cache[mainPath];
    return localRequire(mainPath) as PluginModuleShape;
  }
  const moduleUrl = `${pathToFileURL(mainPath).href}?v=${encodeURIComponent(cacheKey)}`;
  // Dynamic import with runtime specifier string prevents bundler static rewriting.
  return await (import(/* @vite-ignore */ moduleUrl) as Promise<PluginModuleShape>);
}

function resolveActivateFn(loaded: PluginModuleShape): ((context: ExternalCodePluginContext) => unknown) | null {
  if (typeof loaded.activate === "function") return loaded.activate;
  if (typeof loaded.default === "function") {
    return loaded.default as (context: ExternalCodePluginContext) => unknown;
  }
  if (
    loaded.default !== null
    && typeof loaded.default === "object"
    && "activate" in loaded.default
    && typeof loaded.default.activate === "function"
  ) {
    return loaded.default.activate as (context: ExternalCodePluginContext) => unknown;
  }
  return null;
}

/** Loads, isolates, and hot-reloads external local/community code plugins declaring `main`. */
export class ExternalCodePluginRuntime {
  private readonly loadedByPluginId = new Map<string, LoadedCodePlugin>();
  private readonly errorsByPluginId = new Map<string, string>();
  private readonly toolsByName = new Map<string, RegisteredCodeTool>();
  private syncQueue: Promise<void> = Promise.resolve();
  private reloadCounter = 0;

  public constructor(private readonly pluginProvider: EnabledCodePluginProvider) {}

  public synchronize(): Promise<void> {
    const next = this.syncQueue.then(() => this.performSynchronize());
    this.syncQueue = next.catch(() => undefined);
    return next;
  }

  public listTools(): readonly RegisteredCodeTool[] {
    return [...this.toolsByName.values()];
  }

  public hasTool(name: string): boolean {
    return this.toolsByName.has(name);
  }

  public getTool(name: string): RegisteredCodeTool | undefined {
    return this.toolsByName.get(name);
  }

  public async executeTool(
    name: string,
    args: Record<string, unknown>,
    context: ExternalCodeToolExecContext,
  ): Promise<ExternalCodeToolReturn> {
    const tool = this.toolsByName.get(name);
    if (tool === undefined) {
      throw new Error(`External code plugin tool "${name}" is not available.`);
    }
    return tool.execute(args, context);
  }

  public getPluginStatus(pluginId: string): CodePluginStatus {
    const error = this.errorsByPluginId.get(pluginId);
    const loaded = this.loadedByPluginId.get(pluginId);
    const tools: PluginRuntimeToolSummary[] = loaded === undefined
      ? []
      : loaded.tools.map((tool) => ({
          description: tool.description,
          name: tool.qualifiedName,
          permissionCategory: tool.permissionCategory,
        }));
    return {
      ...(error === undefined ? {} : { error }),
      tools,
    };
  }

  public getPromptSummary(): string | null {
    const lines: string[] = [];
    for (const plugin of this.loadedByPluginId.values()) {
      for (const builder of plugin.promptSummaries) {
        try {
          const text = builder();
          if (typeof text === "string" && text.trim().length > 0) {
            lines.push(`- ${plugin.pluginId}: ${text.trim()}`);
          }
        } catch (error) {
          console.warn(`External code plugin prompt summary failed for ${plugin.pluginId}:`, error);
        }
      }
    }
    if (lines.length === 0) return null;
    return `External code plugin context:\n${lines.join("\n")}`;
  }

  public hasRunFinishedHandlers(): boolean {
    for (const plugin of this.loadedByPluginId.values()) {
      if (plugin.onRunFinishedHandlers.length > 0) return true;
    }
    return false;
  }

  public async onRunFinished(context: {
    conversationId: string;
    workspaceRoot: string | null;
  }): Promise<void> {
    for (const plugin of this.loadedByPluginId.values()) {
      for (const handler of plugin.onRunFinishedHandlers) {
        try {
          await handler(context);
        } catch (error) {
          console.warn(`External code plugin onRunFinished failed for ${plugin.pluginId}:`, error);
        }
      }
    }
  }

  public async disposeConversation(conversationId: string): Promise<void> {
    for (const plugin of this.loadedByPluginId.values()) {
      for (const handler of plugin.disposeConversationHandlers) {
        try {
          await handler(conversationId);
        } catch (error) {
          console.warn(`External code plugin disposeConversation failed for ${plugin.pluginId}:`, error);
        }
      }
    }
  }

  public async dispose(): Promise<void> {
    this.syncQueue = this.syncQueue.then(async () => {
      const existing = [...this.loadedByPluginId.values()];
      this.loadedByPluginId.clear();
      this.errorsByPluginId.clear();
      this.toolsByName.clear();
      for (const plugin of existing) {
        await this.runDisposers(plugin);
      }
    }).catch(() => undefined);
    await this.syncQueue;
  }

  private async performSynchronize(): Promise<void> {
    const specs = this.pluginProvider.listEnabledCodePlugins();
    const specsById = new Map(specs.map((spec) => [spec.pluginId, spec]));

    for (const [pluginId, loaded] of this.loadedByPluginId) {
      const next = specsById.get(pluginId);
      if (next === undefined || pluginSignature(next) !== loaded.signature) {
        this.loadedByPluginId.delete(pluginId);
        await this.runDisposers(loaded);
      }
    }

    for (const pluginId of [...this.errorsByPluginId.keys()]) {
      if (!specsById.has(pluginId)) {
        this.errorsByPluginId.delete(pluginId);
      }
    }

    const usedNames = new Set<string>();
    for (const loaded of this.loadedByPluginId.values()) {
      for (const tool of loaded.tools) {
        usedNames.add(tool.qualifiedName);
      }
    }

    for (const spec of specs) {
      const signature = pluginSignature(spec);
      const current = this.loadedByPluginId.get(spec.pluginId);
      if (current !== undefined && current.signature === signature) continue;
      this.errorsByPluginId.delete(spec.pluginId);
      try {
        const loaded = await this.loadSinglePlugin(spec, signature, usedNames);
        this.loadedByPluginId.set(spec.pluginId, loaded);
      } catch (error) {
        this.errorsByPluginId.set(spec.pluginId, describePluginError(error));
      }
    }

    this.toolsByName.clear();
    for (const loaded of this.loadedByPluginId.values()) {
      for (const tool of loaded.tools) {
        this.toolsByName.set(tool.qualifiedName, tool);
      }
    }
  }

  private async loadSinglePlugin(
    spec: EnabledCodePluginSpec,
    signature: string,
    usedNames: Set<string>,
  ): Promise<LoadedCodePlugin> {
    this.reloadCounter += 1;
    const imported = await importPluginModule(spec.mainPath, `${spec.contentHash}-${this.reloadCounter}`);
    const activateFn = resolveActivateFn(imported);
    if (activateFn === null) {
      throw new Error(`插件入口 ${path.basename(spec.mainPath)} 必须导出 activate(ctx) 函数或默认函数。`);
    }

    const tools: RegisteredCodeTool[] = [];
    const onRunFinishedHandlers: LoadedCodePlugin["onRunFinishedHandlers"] = [];
    const disposeConversationHandlers: LoadedCodePlugin["disposeConversationHandlers"] = [];
    const promptSummaries: LoadedCodePlugin["promptSummaries"] = [];
    const disposeCallbacks: (() => Promise<void> | void)[] = [];
    const configSnapshot = structuredClone(spec.config);

    const context: ExternalCodePluginContext = {
      disposeConversation: (handler) => {
        disposeConversationHandlers.push(handler);
      },
      getConfig: () => configSnapshot,
      onRunFinished: (handler) => {
        onRunFinishedHandlers.push(handler);
      },
      pluginId: spec.pluginId,
      pluginRootPath: spec.rootPath,
      registerTool: (toolSpec) => {
        const qualifiedName = buildQualifiedToolName(spec.pluginId, toolSpec.name, usedNames);
        const category = toolSpec.permissionCategory ?? "exec";
        tools.push({
          description: toolSpec.description.trim() || toolSpec.name,
          execute: (args, execContext) => Promise.resolve(toolSpec.execute(args, execContext)),
          ...(toolSpec.executionPolicy === undefined ? {} : { executionPolicy: toolSpec.executionPolicy }),
          localName: toolSpec.name,
          ...(toolSpec.parameters === undefined ? {} : { parameters: toolSpec.parameters }),
          permissionCategory: category,
          pluginId: spec.pluginId,
          pluginName: spec.name,
          qualifiedName,
          ...(toolSpec.requiredSkill === undefined ? {} : { requiredSkill: toolSpec.requiredSkill }),
        });
      },
      setPromptSummary: (builder) => {
        promptSummaries.push(builder);
      },
    };

    try {
      const activationResult = await activateFn(context);
      if (typeof activationResult === "function") {
        disposeCallbacks.push(activationResult as () => Promise<void> | void);
      } else if (
        activationResult !== null
        && typeof activationResult === "object"
        && "dispose" in activationResult
        && typeof activationResult.dispose === "function"
      ) {
        disposeCallbacks.push((activationResult as { dispose: () => Promise<void> | void }).dispose);
      }
      return {
        disposeCallbacks,
        disposeConversationHandlers,
        onRunFinishedHandlers,
        pluginId: spec.pluginId,
        promptSummaries,
        signature,
        tools,
      };
    } catch (error) {
      for (const dispose of disposeCallbacks) {
        await Promise.resolve(dispose()).catch(() => undefined);
      }
      throw error;
    }
  }

  private async runDisposers(plugin: LoadedCodePlugin): Promise<void> {
    for (const dispose of plugin.disposeCallbacks) {
      try {
        await dispose();
      } catch (error) {
        console.warn(`External code plugin dispose failed for ${plugin.pluginId}:`, error);
      }
    }
  }
}
