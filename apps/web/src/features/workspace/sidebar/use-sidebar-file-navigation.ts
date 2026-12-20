import { useCallback, useMemo } from "react";
import { previewFileLanguage, type ProjectEntry } from "@agent/protocol";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import type { ProjectTreeController } from "../../projects/tree/use-project-tree.js";
import {
  directoryPathForFile,
  isProjectPreviewImagePath,
  projectImageNavigation,
} from "./sidebar-file-model.js";
import type { ConfigurationFileTab, ProjectFileTab } from "./sidebar-workspace-types.js";

/** File navigation waits for the current documents' save guards before switching. */
export function useSidebarFileNavigation({
  activeConfigurationTab,
  activeFileTab,
  flushConfigurationFile,
  flushFileSave,
  openFile,
  onRevealFile,
}: {
  activeConfigurationTab: ConfigurationFileTab | null;
  activeFileTab: ProjectFileTab | null;
  flushConfigurationFile: (tab: ConfigurationFileTab) => Promise<boolean>;
  flushFileSave: (tab: ProjectFileTab) => Promise<boolean>;
  openFile: (entry: ProjectEntry) => void;
  onRevealFile?: (path: string, reveal: WorkspaceFileRevealTarget) => void;
}) {
  const openProjectFile = useCallback(async (entry: ProjectEntry, reveal?: WorkspaceFileRevealTarget): Promise<void> => {
    if (activeConfigurationTab !== null && !await flushConfigurationFile({ ...activeConfigurationTab })) return;
    if (activeFileTab !== null && !await flushFileSave({ ...activeFileTab })) return;
    openFile(entry);
    if (entry.kind === "file" && reveal && (reveal.startLine !== undefined || reveal.fragment !== undefined || previewFileLanguage(entry.path))) {
      onRevealFile?.(entry.path, reveal);
    }
  }, [activeConfigurationTab, activeFileTab, flushConfigurationFile, flushFileSave, openFile, onRevealFile]);

  const openProjectFilePath = useCallback(async (
    path: string,
    reveal?: WorkspaceFileRevealTarget,
  ): Promise<void> => {
    await openProjectFile({
      kind: reveal?.directoryHint ? "directory" : "file",
      name: path.replaceAll("\\", "/").split("/").at(-1) ?? path,
      path,
    }, reveal ?? {});
  }, [openProjectFile]);

  return { openProjectFile, openProjectFilePath };
}

export function useProjectImageNavigation(
  path: string | null,
  directories: ProjectTreeController["directories"],
) {
  return useMemo(() => {
    if (path === null || !isProjectPreviewImagePath(path)) return null;
    return projectImageNavigation(directories[directoryPathForFile(path)]?.entries ?? [], path);
  }, [directories, path]);
}
