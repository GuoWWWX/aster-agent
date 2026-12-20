import type { AgentClient } from "@agent/client";
import {
  documentLinkFragment,
  parseLineRangeFragment,
  referencePathCandidates,
} from "@agent/markdown";
import { relativeProjectPathSchema, type ProjectFile } from "@agent/protocol";
import type {
  LoadedReferenceHoverPreview,
  ReferenceHoverPreviewTarget,
} from "./reference-hover-preview.js";
import {
  parseWorkspaceFileReference,
  type WorkspaceFileRevealTarget,
} from "./workspace-file-link.js";

export type WorkspaceFileHoverLoaderOptions = {
  agentClient: AgentClient;
  projectId: string;
  projectRootPath?: string | null | undefined;
  currentFilePath?: string | undefined;
  currentFileContent?: string | undefined;
};

export type ResolvedHoverWorkspaceTarget = {
  candidates: string[];
  reveal?: WorkspaceFileRevealTarget;
};

export function isMarkdownDocumentPath(path: string): boolean {
  return /\.(?:md|markdown|mdx)$/iu.test(path.trim());
}

/** 解析 Markdown 或聊天引用目标，输出按优先级排序的工作区候选路径与定位信息。 */
export function resolveWorkspaceHoverTarget(
  href: string,
  projectRootPath?: string | null,
  currentFilePath?: string,
): ResolvedHoverWorkspaceTarget | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("#")) {
    if (!currentFilePath) return null;
    const range = parseLineRangeFragment(trimmed);
    const reveal: WorkspaceFileRevealTarget = {
      fragment: trimmed,
      ...(range === null ? {} : { startLine: range.startLine, endLine: range.endLine }),
    };
    return { candidates: [currentFilePath], reveal };
  }

  const parsed = parseWorkspaceFileReference(trimmed, projectRootPath);
  const candidates: string[] = [];
  const pushCandidate = (candidate: string) => {
    const valid = relativeProjectPathSchema.safeParse(candidate);
    if (!valid.success || valid.data.length === 0) return;
    if (!candidates.includes(valid.data)) candidates.push(valid.data);
  };

  const hasColonRange = /:\d+(?:-L?\d+)?(?:$|[?#])/iu.test(trimmed);
  if (currentFilePath !== undefined && !hasColonRange) {
    for (const candidate of referencePathCandidates(trimmed, currentFilePath, { allowAnyExtension: true })) {
      pushCandidate(candidate);
    }
  }
  if (parsed !== null) {
    pushCandidate(parsed.path);
  }
  if (candidates.length === 0 && !hasColonRange) {
    for (const candidate of referencePathCandidates(trimmed, undefined, { allowAnyExtension: true })) {
      pushCandidate(candidate);
    }
  }
  if (candidates.length === 0) return null;

  let reveal: WorkspaceFileRevealTarget | undefined;
  if (parsed !== null) {
    if (parsed.fragment !== undefined || parsed.startLine !== undefined) {
      reveal = {
        ...(parsed.fragment === undefined ? {} : { fragment: parsed.fragment }),
        ...(parsed.startLine === undefined ? {} : { startLine: parsed.startLine }),
        ...(parsed.endLine === undefined ? {} : { endLine: parsed.endLine }),
      };
    }
  } else {
    const rawFragment = documentLinkFragment(trimmed);
    if (rawFragment !== undefined) {
      let decodedFragment: string;
      try {
        decodedFragment = `#${decodeURIComponent(rawFragment.slice(1))}`;
      } catch {
        decodedFragment = rawFragment;
      }
      const range = parseLineRangeFragment(decodedFragment);
      reveal = {
        fragment: decodedFragment,
        ...(range === null ? {} : { startLine: range.startLine, endLine: range.endLine }),
      };
    }
  }

  return reveal === undefined ? { candidates } : { candidates, reveal };
}

/** 根据候选路径依次尝试读取工作区文件并组装 Hover 预览数据。 */
export async function loadWorkspaceFileHoverPreview(
  target: ReferenceHoverPreviewTarget,
  options: WorkspaceFileHoverLoaderOptions,
): Promise<LoadedReferenceHoverPreview | null> {
  const resolved = resolveWorkspaceHoverTarget(
    target.href,
    options.projectRootPath,
    options.currentFilePath,
  );
  if (resolved === null) return null;

  const { reveal } = resolved;
  if (
    options.currentFilePath !== undefined
    && options.currentFileContent !== undefined
    && resolved.candidates.length === 1
    && resolved.candidates[0] === options.currentFilePath
  ) {
    return {
      path: options.currentFilePath,
      title: target.label ?? options.currentFilePath,
      content: options.currentFileContent,
      isMarkdown: isMarkdownDocumentPath(options.currentFilePath),
      ...(reveal?.fragment === undefined ? {} : { fragment: reveal.fragment }),
      ...(reveal?.startLine === undefined ? {} : { startLine: reveal.startLine }),
      ...(reveal?.endLine === undefined ? {} : { endLine: reveal.endLine }),
    };
  }

  let matchedFile: ProjectFile | null = null;
  for (const candidate of resolved.candidates) {
    try {
      const file = await options.agentClient.readProjectFile({
        projectId: options.projectId,
        path: candidate,
      });
      matchedFile = file;
      break;
    } catch {
      // 候选路径不存在或无权读取时尝试下一个候选。
    }
  }
  if (matchedFile === null) return null;

  return {
    path: matchedFile.path,
    title: target.label ?? matchedFile.name,
    content: matchedFile.content ?? "",
    isMarkdown: isMarkdownDocumentPath(matchedFile.path),
    isBinary: matchedFile.isBinary,
    truncated: matchedFile.truncated,
    ...(reveal?.fragment === undefined ? {} : { fragment: reveal.fragment }),
    ...(reveal?.startLine === undefined ? {} : { startLine: reveal.startLine }),
    ...(reveal?.endLine === undefined ? {} : { endLine: reveal.endLine }),
  };
}
