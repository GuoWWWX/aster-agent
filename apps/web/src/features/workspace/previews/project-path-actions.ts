import type { ProjectSummary, SystemEditor } from "@agent/protocol";
import { showMessage } from "@agent/ui";
import { getUserErrorMessage, type AgentClient } from "@agent/client";

/** Resolves a project's root directory path from the active selection or known project list. */
export function resolveProjectRootPath(
  projectId: string,
  projects: readonly ProjectSummary[],
  activeProject: ProjectSummary | null,
): string | null {
  if (activeProject?.id === projectId) return activeProject.rootPath;
  return projects.find((project) => project.id === projectId)?.rootPath ?? null;
}

/** Joins a project-relative path onto a project root using the root's path separator convention. */
export function joinProjectAbsolutePath(
  rootPath: string | null | undefined,
  relativePath: string,
): string | null {
  if (rootPath === null || rootPath === undefined) return null;
  const trimmedRoot = rootPath.trim();
  if (trimmedRoot.length === 0) return null;
  const cleanedRelative = relativePath.trim().replace(/^[\\/]+|[\\/]+$/gu, "");
  if (cleanedRelative.length === 0) return trimmedRoot;
  const separator = trimmedRoot.includes("\\") ? "\\" : "/";
  const base = trimmedRoot === "/" ? "" : trimmedRoot.replace(/[\\/]+$/u, "");
  const normalizedRelative = cleanedRelative.replace(/[\\/]+/gu, separator);
  return `${base}${separator}${normalizedRelative}`;
}

/** Writes a path value to the system clipboard and presents consistent toast feedback. */
export async function copyPathWithToast(
  agentClient: AgentClient | undefined,
  value: string,
  label: string,
): Promise<void> {
  try {
    if (agentClient !== undefined) {
      await agentClient.writeClipboardText(value);
    } else if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(value);
    } else {
      throw new Error("剪贴板不可用");
    }
    showMessage({ id: `copy-path:${label}`, title: `已复制${label}`, type: "success" });
  } catch (reason) {
    showMessage({
      description: getUserErrorMessage(reason, `无法复制${label}`),
      id: `copy-path:${label}`,
      title: `无法复制${label}`,
      type: "error",
    });
  }
}

/** Reveals a project file or directory (or opens project root) in the system file explorer. */
export async function revealProjectPathWithToast(
  agentClient: AgentClient | undefined,
  projectId: string,
  relativePath: string,
): Promise<void> {
  if (agentClient === undefined) return;
  const normalized = relativePath.trim().replace(/^[\\/]+|[\\/]+$/gu, "");
  try {
    if (normalized.length === 0) {
      await agentClient.openProjectDirectory({ projectId });
    } else {
      await agentClient.revealProjectFileInFolder({ path: normalized, projectId });
    }
  } catch (reason) {
    showMessage({
      description: getUserErrorMessage(reason, "无法在资源管理器中打开"),
      id: "reveal-project-path",
      title: "无法在资源管理器中打开",
      type: "error",
    });
  }
}

/** Opens a project file with the OS default application and surfaces errors via toast. */
export async function openProjectFileExternalWithToast(
  agentClient: AgentClient | undefined,
  projectId: string,
  relativePath: string,
): Promise<void> {
  if (agentClient === undefined) return;
  try {
    await agentClient.openProjectFileExternal({ path: relativePath, projectId });
  } catch (reason) {
    showMessage({
      description: getUserErrorMessage(reason, "无法用默认应用打开文件"),
      id: "open-project-file-external",
      title: "无法用默认应用打开文件",
      type: "error",
    });
  }
}

const systemEditorsCache = new WeakMap<AgentClient, Promise<readonly SystemEditor[]>>();

/** Extracts the terminal file or folder name from a relative or raw path. */
export function fileNameFromRelativePath(relativePath: string): string {
  const trimmed = relativePath.trim().replace(/[\\/]+$/u, "");
  if (trimmed.length === 0 || trimmed === ".") return ".";
  const segments = trimmed.split(/[\\/]/u);
  return segments[segments.length - 1] || trimmed;
}

/** Loads detected local editors once per active client instance, retrying cleanly if a lookup fails. */
export function loadSystemEditors(
  agentClient: AgentClient | undefined,
): Promise<readonly SystemEditor[]> {
  if (agentClient === undefined) return Promise.resolve([]);
  const cached = systemEditorsCache.get(agentClient);
  if (cached !== undefined) return cached;
  const pending = agentClient.listSystemEditors()
    .catch(() => {
      if (systemEditorsCache.get(agentClient) === pending) {
        systemEditorsCache.delete(agentClient);
      }
      return [] as readonly SystemEditor[];
    });
  systemEditorsCache.set(agentClient, pending);
  return pending;
}

/** Opens a project file in the chosen system editor at an optional 1-based line number. */
export async function openProjectFileWithEditorWithToast(
  agentClient: AgentClient | undefined,
  input: { editorId: string; editorName: string; projectId: string; path: string; line?: number },
): Promise<void> {
  if (agentClient === undefined) return;
  try {
    await agentClient.openProjectFileWithEditor({
      editorId: input.editorId,
      path: input.path,
      projectId: input.projectId,
      ...(input.line === undefined ? {} : { line: input.line }),
    });
  } catch (reason) {
    showMessage({
      description: getUserErrorMessage(reason, `无法使用 ${input.editorName} 打开文件`),
      id: `open-project-file-editor-${input.editorId}`,
      title: `无法使用 ${input.editorName} 打开文件`,
      type: "error",
    });
  }
}
