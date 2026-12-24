import {
  createSkillMarkdown,
  mcpServerConfigurationSchema,
  parseSkillMarkdown,
  type ConfigurationWorkspaceDirectoryListing,
  type ConfigurationWorkspaceEntry,
  type ConfigurationWorkspaceFile,
  type ConfigurationWorkspaceKind,
  type CreateConfigurationWorkspaceEntryInput,
  type CreateProjectEntryInput,
  type CreateSkillDocumentInput,
  type DeleteConfigurationWorkspaceEntryInput,
  type GitReviewSnapshot,
  type HtmlPreview,
  type HtmlPreviewRequest,
  type ListConfigurationWorkspaceEntriesInput,
  type ListProjectEntriesInput,
  type ManagedBrowserSession,
  type ManagedBrowserSnapshot,
  type McpServerConfiguration,
  type OfficeDocumentPreview,
  type ProjectDirectoryListing,
  type ProjectEntry,
  type ProjectFile,
  type ProjectPreviewImage,
  type ProjectReferenceInput,
  type ProjectSummary,
  type ReadConfigurationWorkspaceFileInput,
  type ReadProjectFileInput,
  type ReadProjectOfficePreviewInput,
  type RenameProjectInput,
  type ReorderProjectsInput,
  type SetProjectPinnedInput,
  type SetProjectTeamsInNavigatorInput,
  type SkillDiscoveryResult,
  type SkillDocument,
  type SkillDocumentReferenceInput,
  type SkillDocumentSaveInput,
  type SystemEditor,
  type TerminalSession,
  type TerminalSessionOutput,
  type WriteConfigurationWorkspaceFileInput,
  type WriteProjectFileInput,
} from "@agent/protocol";
import { createMockOfficePreview } from "./fixtures.js";
import type { MockClientHost, MockClientState, MockConfigurationWorkspace } from "./state.js";

function skillWorkspaceKey(entryPath: string): string {
  return `skill:${entryPath}`;
}

function ensureMockSkillWorkspace(
  state: MockClientState,
  entryPath: string,
  content: string,
): MockConfigurationWorkspace {
  const key = skillWorkspaceKey(entryPath);
  let workspace = state.configurationWorkspaces.get(key);
  if (workspace === undefined) {
    workspace = {
      directories: new Set(["", "assets", "references", "scripts"]),
      files: new Map([["SKILL.md", content]]),
    };
    state.configurationWorkspaces.set(key, workspace);
  }
  return workspace;
}

function resolveConfigurationWorkspace(
  state: MockClientState,
  kind: ConfigurationWorkspaceKind,
  configurationId: string,
): MockConfigurationWorkspace {
  if (kind === "mcp") {
    const server = state.integrationConfiguration.mcpServers.find(
      (candidate) => candidate.id === configurationId,
    );
    if (server === undefined) throw new Error("The mock MCP server is unavailable.");
    return state.ensureMockMcpWorkspace(server);
  }
  const skill = state.integrationConfiguration.skills.find(
    (candidate) => candidate.id === configurationId,
  );
  if (skill === undefined) throw new Error("The mock Skill is unavailable.");
  const document = state.skillDocuments.get(skill.entryPath);
  if (document === undefined) throw new Error("The mock Skill document is unavailable.");
  return ensureMockSkillWorkspace(state, skill.entryPath, document.content);
}

function configurationWorkspaceRootPath(
  kind: ConfigurationWorkspaceKind,
  configurationId: string,
): string {
  return kind === "mcp"
    ? `C:\\mock-settings\\mcp\\${configurationId}`
    : `C:\\mock-settings\\skills\\${configurationId}`;
}

function isProtectedConfigurationWorkspacePath(
  kind: ConfigurationWorkspaceKind,
  path: string,
): boolean {
  return path === (kind === "mcp" ? "mcp.json" : "SKILL.md");
}

function assertConfigurationWorkspacePath(path: string, allowRoot = false): string {
  if (allowRoot && path.length === 0) return path;
  if (
    path.startsWith("/")
    || path.includes("\\")
    || path.includes("\u0000")
    || path.split("/").some((segment) => segment.length === 0 || segment === "." || segment === "..")
  ) {
    throw new Error("The mock configuration workspace path is invalid.");
  }
  return path;
}

function toConfigurationWorkspaceFile(
  kind: ConfigurationWorkspaceKind,
  configurationId: string,
  path: string,
  content: string,
): ConfigurationWorkspaceFile {
  return {
    byteLength: new TextEncoder().encode(content).byteLength,
    configurationId,
    content,
    isBinary: false,
    isProtected: isProtectedConfigurationWorkspacePath(kind, path),
    kind,
    name: path.split("/").at(-1) ?? path,
    path,
    truncated: false,
  };
}

export function addProject(): Promise<ProjectSummary | null> {
  return Promise.reject(
    new Error("Project selection is unavailable in the mock host."),
  );
}

export function pickProjectDirectories(): Promise<string[]> {
  return Promise.reject(
    new Error("Project selection is unavailable in the mock host."),
  );
}

export function createProject(): Promise<ProjectSummary> {
  return Promise.reject(
    new Error("Project creation is unavailable in the mock host."),
  );
}

export function updateProject(): Promise<ProjectSummary> {
  return Promise.reject(
    new Error("Project editing is unavailable in the mock host."),
  );
}

export function createProjectEntry(
  state: MockClientState,
  input: CreateProjectEntryInput,
): Promise<ProjectEntry> {
  if (input.projectId !== state.project?.id) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  const segments = input.path.split("/");
  const name = segments.pop() ?? "";
  const directoryPath = segments.join("/");
  const directoryExists = directoryPath.length === 0
    || [...state.projectEntriesByDirectory.values()].some((entries) =>
      entries.some((entry) => entry.kind === "directory" && entry.path === directoryPath)
    );
  const entryExists = [...state.projectEntriesByDirectory.values()].some((entries) =>
    entries.some((entry) => entry.path === input.path)
  );
  if (!directoryExists || entryExists) {
    return Promise.reject(new Error("The mock project entry cannot be created."));
  }
  const entry: ProjectEntry = { kind: input.kind, name, path: input.path };
  const entries = state.projectEntriesByDirectory.get(directoryPath) ?? [];
  state.projectEntriesByDirectory.set(directoryPath, [...entries, entry]);
  if (input.kind === "directory") {
    state.projectEntriesByDirectory.set(input.path, []);
  } else {
    state.projectFileContents.set(input.path, "");
  }
  return Promise.resolve({ ...entry });
}

export function listProjectEntries(
  state: MockClientState,
  input: ListProjectEntriesInput,
): Promise<ProjectDirectoryListing> {
  if (input.projectId !== state.project?.id) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }

  return Promise.resolve({
    directoryPath: input.directoryPath,
    entries: [...(state.projectEntriesByDirectory.get(input.directoryPath) ?? [])].map(
      (entry, index) => ({
        ...entry,
        modifiedAt: new Date(Date.UTC(2026, 7, index + 1)).toISOString(),
      }),
    ),
    projectId: input.projectId,
    truncated: false,
  });
}

export function listProjects(state: MockClientState): Promise<ProjectSummary[]> {
  return Promise.resolve(state.project === null ? [] : [{ ...state.project }]);
}

export function readProjectOfficePreview(input: ReadProjectOfficePreviewInput): Promise<OfficeDocumentPreview> {
  return Promise.resolve(createMockOfficePreview(input.projectId, input.path));
}

export function readProjectFile(
  state: MockClientState,
  input: ReadProjectFileInput,
): Promise<ProjectFile> {
  if (input.projectId !== state.project?.id) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  const content = state.projectFileContents.get(input.path);
  if (content === undefined) {
    return Promise.reject(new Error("The mock file is unavailable."));
  }
  return Promise.resolve({
    byteLength: new TextEncoder().encode(content).byteLength,
    content,
    isBinary: false,
    name: input.path.split("/").at(-1) ?? input.path,
    path: input.path,
    projectId: input.projectId,
    truncated: false,
  });
}

export function writeProjectFile(
  state: MockClientState,
  input: WriteProjectFileInput,
): Promise<ProjectFile> {
  if (input.projectId !== state.project?.id) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  const current = state.projectFileContents.get(input.path) ?? null;
  if (current !== input.expectedContent) {
    const error = new Error("The mock file changed after it was opened.");
    Object.assign(error, { code: "FILE_CHANGED" });
    return Promise.reject(error);
  }
  state.projectFileContents.set(input.path, input.content);
  return Promise.resolve({
    byteLength: new TextEncoder().encode(input.content).byteLength,
    content: input.content,
    isBinary: false,
    name: input.path.split("/").at(-1) ?? input.path,
    path: input.path,
    projectId: input.projectId,
    truncated: false,
  });
}

export function readProjectPreviewImage(): Promise<ProjectPreviewImage> {
  return Promise.reject(new Error("Preview images are unavailable in the mock host."));
}

export function renameProject(state: MockClientState, input: RenameProjectInput): Promise<ProjectSummary> {
  if (state.project?.id !== input.projectId) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  state.project = { ...state.project, name: input.name.trim() };
  return Promise.resolve({ ...state.project });
}

export function reorderProjects(
  state: MockClientState,
  host: MockClientHost,
  input: ReorderProjectsInput,
): Promise<ProjectSummary[]> {
  if (
    state.project === null
    || input.projectIds.length !== 1
    || input.projectIds[0] !== state.project.id
  ) {
    return Promise.reject(new Error("The mock project order is invalid."));
  }
  return host.listProjects();
}

export function openProjectDirectory(): Promise<void> {
  return Promise.reject(new Error("请在桌面应用中打开项目目录"));
}

export function revealProjectFileInFolder(): Promise<void> {
  return Promise.resolve();
}

export function openProjectFileExternal(): Promise<void> {
  return Promise.resolve();
}

export function listSystemEditors(): Promise<SystemEditor[]> {
  return Promise.resolve([]);
}

export function openProjectFileWithEditor(): Promise<void> {
  return Promise.resolve();
}

export function removeProject(state: MockClientState, input: ProjectReferenceInput): Promise<void> {
  if (state.project?.id !== input.projectId) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  state.project = null;
  for (let index = state.conversations.length - 1; index >= 0; index -= 1) {
    if (state.conversations[index]?.projectId === input.projectId) {
      state.conversations.splice(index, 1);
    }
  }
  return Promise.resolve();
}

export function setProjectPinned(state: MockClientState, input: SetProjectPinnedInput): Promise<ProjectSummary> {
  if (state.project?.id !== input.projectId) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  state.project = { ...state.project, isPinned: input.pinned };
  return Promise.resolve({ ...state.project });
}

export function setProjectTeamsInNavigator(
  state: MockClientState,
  input: SetProjectTeamsInNavigatorInput,
): Promise<ProjectSummary> {
  if (state.project?.id !== input.projectId) {
    return Promise.reject(new Error("The mock project is unavailable."));
  }
  state.project = {
    ...state.project,
    showTeamsInNavigator: input.showTeamsInNavigator,
  };
  return Promise.resolve({ ...state.project });
}

export function chooseSkillDirectory(): Promise<SkillDiscoveryResult | null> {
  return Promise.resolve(null);
}

export function createSkillDocument(
  state: MockClientState,
  input?: CreateSkillDocumentInput,
): Promise<SkillDocument> {
  const rootPath = input?.directoryPath ?? "C:\\mock-skills";
  if (
    rootPath !== "C:\\mock-skills"
    && !state.integrationConfiguration.skillDirectories.includes(rootPath)
  ) {
    return Promise.reject(new Error("只能在默认目录或已登记的 Skill 目录中创建。"));
  }
  let suffix = state.skillDocuments.size + 1;
  let name = suffix === 1 ? "new-skill" : `new-skill-${suffix}`;
  let entryPath = `${rootPath}\\${name}\\SKILL.md`;
  while (state.skillDocuments.has(entryPath)) {
    suffix += 1;
    name = `new-skill-${suffix}`;
    entryPath = `${rootPath}\\${name}\\SKILL.md`;
  }
  const content = createSkillMarkdown({
    description: "说明该 Skill 应在什么情况下使用。",
    name,
  });
  const document = { content, entryPath, metadata: parseSkillMarkdown(content).metadata };
  state.skillDocuments.set(entryPath, structuredClone(document));
  state.configurationWorkspaces.set(skillWorkspaceKey(entryPath), {
    directories: new Set(["", "assets", "references", "scripts"]),
    files: new Map([["SKILL.md", content]]),
  });
  if (!state.integrationConfiguration.skills.some((skill) => skill.entryPath === entryPath)) {
    state.integrationConfiguration = {
      ...state.integrationConfiguration,
      skills: [...state.integrationConfiguration.skills, {
        description: document.metadata.description,
        enabled: true,
        entryPath,
        id: name,
        mcpDependencies: [],
        name,
        scope: "user",
        version: "",
      }],
    };
  }
  return Promise.resolve(structuredClone(document));
}

export function discoverSkillDocuments(state: MockClientState): Promise<SkillDiscoveryResult> {
  return Promise.resolve({
    defaultDirectoryPath: "C:\\mock-skills",
    documents: [...state.skillDocuments.values()].map((document) => structuredClone(document)),
  });
}

export function importSkillDocument(): Promise<SkillDocument | null> {
  return Promise.resolve(null);
}

export function readSkillDocument(state: MockClientState, input: SkillDocumentReferenceInput): Promise<SkillDocument> {
  const document = state.skillDocuments.get(input.entryPath);
  return document === undefined
    ? Promise.reject(new Error("The mock Skill document is unavailable."))
    : Promise.resolve(structuredClone(document));
}

export function deleteSkillDocument(state: MockClientState, input: SkillDocumentReferenceInput): Promise<void> {
  state.skillDocuments.delete(input.entryPath);
  state.integrationConfiguration = {
    ...state.integrationConfiguration,
    skills: state.integrationConfiguration.skills.filter((skill) => skill.entryPath !== input.entryPath),
  };
  return Promise.resolve();
}

export function saveSkillDocument(state: MockClientState, input: SkillDocumentSaveInput): Promise<SkillDocument> {
  if (!state.skillDocuments.has(input.entryPath)) {
    return Promise.reject(new Error("The mock Skill document is unavailable."));
  }
  const document = {
    content: input.content,
    entryPath: input.entryPath,
    metadata: parseSkillMarkdown(input.content).metadata,
  };
  state.skillDocuments.set(input.entryPath, structuredClone(document));
  const workspace = ensureMockSkillWorkspace(state, input.entryPath, input.content);
  workspace.files.set("SKILL.md", input.content);
  return Promise.resolve(structuredClone(document));
}

export function listConfigurationWorkspaceEntries(
  state: MockClientState,
  input: ListConfigurationWorkspaceEntriesInput,
): Promise<ConfigurationWorkspaceDirectoryListing> {
  const workspace = resolveConfigurationWorkspace(state, input.kind, input.configurationId);
  const directoryPath = assertConfigurationWorkspacePath(input.directoryPath, true);
  if (!workspace.directories.has(directoryPath)) {
    return Promise.reject(new Error("The mock configuration workspace directory is unavailable."));
  }
  const prefix = directoryPath.length === 0 ? "" : `${directoryPath}/`;
  const entryPaths = new Set<string>();
  for (const candidate of workspace.directories) {
    if (candidate.length === 0 || !candidate.startsWith(prefix)) continue;
    const remainder = candidate.slice(prefix.length);
    if (!remainder.includes("/")) entryPaths.add(candidate);
  }
  for (const candidate of workspace.files.keys()) {
    if (!candidate.startsWith(prefix)) continue;
    const remainder = candidate.slice(prefix.length);
    if (!remainder.includes("/")) entryPaths.add(candidate);
  }
  const entries = [...entryPaths].map((path) => ({
    isProtected: isProtectedConfigurationWorkspacePath(input.kind, path),
    kind: workspace.directories.has(path) ? "directory" as const : "file" as const,
    modifiedAt: new Date().toISOString(),
    name: path.split("/").at(-1) ?? path,
    path,
  })).sort((left, right) => (
    left.kind === right.kind
      ? left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" })
      : left.kind === "directory" ? -1 : 1
  ));
  return Promise.resolve({
    configurationId: input.configurationId,
    directoryPath,
    entries,
    kind: input.kind,
    rootPath: configurationWorkspaceRootPath(input.kind, input.configurationId),
    truncated: false,
  });
}

export function createConfigurationWorkspaceEntry(
  state: MockClientState,
  input: CreateConfigurationWorkspaceEntryInput,
): Promise<ConfigurationWorkspaceEntry> {
  const workspace = resolveConfigurationWorkspace(state, input.kind, input.configurationId);
  const path = assertConfigurationWorkspacePath(input.path);
  if (isProtectedConfigurationWorkspacePath(input.kind, path)) {
    return Promise.reject(new Error("The required configuration entry cannot be replaced."));
  }
  if (workspace.directories.has(path) || workspace.files.has(path)) {
    return Promise.reject(new Error("The mock configuration workspace entry already exists."));
  }
  const parentPath = path.includes("/") ? (path.slice(0, path.lastIndexOf("/"))) : "";
  if (!workspace.directories.has(parentPath)) {
    return Promise.reject(new Error("The mock configuration workspace parent directory is unavailable."));
  }
  const name = path.split("/").at(-1) ?? path;
  if (input.entryKind === "directory") {
    workspace.directories.add(path);
  } else {
    workspace.files.set(path, "");
  }
  return Promise.resolve({
    isProtected: false,
    kind: input.entryKind,
    name,
    path,
  });
}

export function deleteConfigurationWorkspaceEntry(
  state: MockClientState,
  input: DeleteConfigurationWorkspaceEntryInput,
): Promise<void> {
  const workspace = resolveConfigurationWorkspace(state, input.kind, input.configurationId);
  const path = assertConfigurationWorkspacePath(input.path);
  if (isProtectedConfigurationWorkspacePath(input.kind, path)) {
    return Promise.reject(new Error("The required configuration entry cannot be deleted."));
  }
  if (workspace.files.delete(path)) return Promise.resolve();
  if (!workspace.directories.has(path)) {
    return Promise.reject(new Error("The mock configuration workspace entry is unavailable."));
  }
  const prefix = `${path}/`;
  for (const directoryPath of workspace.directories) {
    if (directoryPath === path || directoryPath.startsWith(prefix)) {
      workspace.directories.delete(directoryPath);
    }
  }
  for (const filePath of workspace.files.keys()) {
    if (filePath.startsWith(prefix)) workspace.files.delete(filePath);
  }
  return Promise.resolve();
}

export function readConfigurationWorkspaceFile(
  state: MockClientState,
  input: ReadConfigurationWorkspaceFileInput,
): Promise<ConfigurationWorkspaceFile> {
  const workspace = resolveConfigurationWorkspace(state, input.kind, input.configurationId);
  const path = assertConfigurationWorkspacePath(input.path);
  const content = workspace.files.get(path);
  if (content === undefined) {
    return Promise.reject(new Error("The mock configuration workspace file is unavailable."));
  }
  return Promise.resolve(toConfigurationWorkspaceFile(input.kind, input.configurationId, path, content));
}

export function writeConfigurationWorkspaceFile(
  state: MockClientState,
  input: WriteConfigurationWorkspaceFileInput,
): Promise<ConfigurationWorkspaceFile> {
  const workspace = resolveConfigurationWorkspace(state, input.kind, input.configurationId);
  const path = assertConfigurationWorkspacePath(input.path);
  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (!workspace.directories.has(parentPath)) {
    return Promise.reject(new Error("The mock configuration workspace parent directory is unavailable."));
  }

  if (input.kind === "mcp" && path === "mcp.json") {
    let server: McpServerConfiguration;
    try {
      server = mcpServerConfigurationSchema.parse(JSON.parse(input.content));
    } catch {
      return Promise.reject(new Error("mcp.json 必须是有效的 MCP Server JSON 配置。"));
    }
    if (server.id !== input.configurationId) {
      return Promise.reject(new Error("mcp.json 中的 id 不能改变当前 MCP Server。"));
    }
    if (!state.integrationConfiguration.mcpServers.some((candidate) => candidate.id === server.id)) {
      return Promise.reject(new Error("The mock MCP server is unavailable."));
    }
    state.integrationConfiguration = {
      ...state.integrationConfiguration,
      mcpServers: state.integrationConfiguration.mcpServers.map((candidate) => (
        candidate.id === server.id ? server : candidate
      )),
    };
    const content = `${JSON.stringify(server, null, 2)}\n`;
    workspace.files.set(path, content);
    return Promise.resolve(toConfigurationWorkspaceFile(input.kind, input.configurationId, path, content));
  }

  if (input.kind === "skill" && path === "SKILL.md") {
    let metadata: SkillDocument["metadata"];
    try {
      metadata = parseSkillMarkdown(input.content).metadata;
    } catch (reason) {
      return Promise.reject(
        reason instanceof Error ? reason : new Error("The mock Skill document is invalid."),
      );
    }
    const skill = state.integrationConfiguration.skills.find(
      (candidate) => candidate.id === input.configurationId,
    );
    if (skill === undefined) return Promise.reject(new Error("The mock Skill is unavailable."));
    state.integrationConfiguration = {
      ...state.integrationConfiguration,
      skills: state.integrationConfiguration.skills.map((candidate) => (
        candidate.id === skill.id
          ? { ...candidate, description: metadata.description, name: metadata.name }
          : candidate
      )),
    };
    const document = {
      content: input.content,
      entryPath: skill.entryPath,
      metadata,
    };
    state.skillDocuments.set(skill.entryPath, structuredClone(document));
  }

  workspace.files.set(path, input.content);
  return Promise.resolve(toConfigurationWorkspaceFile(
    input.kind,
    input.configurationId,
    path,
    input.content,
  ));
}

export function htmlPreview(input: HtmlPreviewRequest): Promise<HtmlPreview | null> {
  void input;
  return Promise.reject(new Error("HTML 本地预览请在桌面应用中使用。"));
}

export function writeClipboardText(text: string): Promise<void> {
  const clipboard = globalThis.navigator.clipboard;
  if (clipboard === undefined) {
    return Promise.reject(new Error("Clipboard access is unavailable in the browser preview."));
  }
  return clipboard.writeText(text);
}

export function getGitReviewSnapshot(): Promise<GitReviewSnapshot> {
  return Promise.reject(new Error("Git review is unavailable in the mock host."));
}

export function getGitFileDiff(): Promise<never> {
  return Promise.reject(new Error("Git review is unavailable in the mock host."));
}

export function runGitOperation(): Promise<GitReviewSnapshot> {
  return Promise.reject(new Error("Git review is unavailable in the mock host."));
}

export function openTerminalSession(): Promise<TerminalSession> {
  return Promise.reject(new Error("Terminal sessions are unavailable in the mock host."));
}

export function readTerminalSessionOutput(): Promise<TerminalSessionOutput> {
  return Promise.reject(new Error("Terminal sessions are unavailable in the mock host."));
}

export function writeTerminalSession(): Promise<void> {
  return Promise.reject(new Error("Terminal sessions are unavailable in the mock host."));
}

export function resizeTerminalSession(): Promise<void> {
  return Promise.reject(new Error("Terminal sessions are unavailable in the mock host."));
}

export function closeTerminalSession(): Promise<void> {
  return Promise.reject(new Error("Terminal sessions are unavailable in the mock host."));
}

export function openManagedBrowser(): Promise<ManagedBrowserSession> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}

export function navigateManagedBrowser(): Promise<void> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}

export function commandManagedBrowser(): Promise<void> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}

export function captureManagedBrowser(): Promise<ManagedBrowserSnapshot> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}

export function setManagedBrowserBounds(): Promise<void> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}

export function closeManagedBrowser(): Promise<void> {
  return Promise.reject(new Error("Managed browser is unavailable in the mock host."));
}
