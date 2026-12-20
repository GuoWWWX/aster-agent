import { parseLineRangeFragment } from "@agent/markdown";
import { relativeProjectPathSchema } from "@agent/protocol";

export type WorkspaceFileRevealTarget = {
  preview?: boolean;
  splitPreview?: boolean;
  directoryHint?: boolean;
  fragment?: string;
  startLine?: number;
  endLine?: number;
};

export type ParsedWorkspaceFileReference = WorkspaceFileRevealTarget & {
  path: string;
};

function normalizePath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

function splitFragmentAndQuery(rawHref: string): { rawPath: string; fragment?: string } {
  const trimmed = rawHref.trim();
  const hashIndex = trimmed.indexOf("#");
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const fragment = hashIndex >= 0 && hashIndex < trimmed.length - 1
    ? trimmed.slice(hashIndex + 1)
    : undefined;
  const queryIndex = withoutHash.indexOf("?");
  const rawPath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  return fragment === undefined ? { rawPath } : { rawPath, fragment };
}

function stripTrailingColonLineRange(path: string): { path: string; startLine?: number; endLine?: number } {
  const lastSlash = path.lastIndexOf("/");
  const baseName = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
  const colonMatch = /^(.+?):([1-9]\d*)(?:-L?([1-9]\d*))?$/iu.exec(baseName);
  if (colonMatch === null) return { path };
  const cleanName = colonMatch[1];
  const startLine = Number(colonMatch[2]);
  const endLine = colonMatch[3] === undefined ? startLine : Number(colonMatch[3]);
  if (
    cleanName === undefined
    || cleanName.length === 0
    || !Number.isSafeInteger(startLine)
    || !Number.isSafeInteger(endLine)
    || endLine < startLine
  ) {
    return { path };
  }
  const cleanPath = lastSlash >= 0 ? `${path.slice(0, lastSlash + 1)}${cleanName}` : cleanName;
  return { path: cleanPath, startLine, endLine };
}

function fileUrlToFilesystemPath(rawPath: string): string | null {
  if (!/^file:\/\//iu.test(rawPath)) return null;
  if (!/^file:\/\/\//iu.test(rawPath)) return null;
  let rest = rawPath.slice("file://".length);
  if (/^\/[a-z]:[\\/]/iu.test(rest)) {
    rest = rest.slice(1);
  }
  return rest.replaceAll("\\", "/");
}

function stripProjectRootPrefix(absolutePath: string, projectRootPath: string): string | null {
  const cleanRoot = normalizePath(projectRootPath.replaceAll("\\", "/").replace(/\/+$/u, ""));
  const cleanTarget = normalizePath(absolutePath.replaceAll("\\", "/"));
  if (cleanRoot === null || cleanTarget === null) return null;

  const isWindowsDrive = /^[a-z]:\//iu.test(projectRootPath.replaceAll("\\", "/"));
  const rootPrefix = projectRootPath.replaceAll("\\", "/").startsWith("/")
    ? `/${cleanRoot}`
    : cleanRoot;
  const targetNormalized = absolutePath.replaceAll("\\", "/").startsWith("/")
    ? `/${cleanTarget}`
    : cleanTarget;

  const compareRoot = isWindowsDrive ? rootPrefix.toLocaleLowerCase("en-US") : rootPrefix;
  const compareTarget = isWindowsDrive ? targetNormalized.toLocaleLowerCase("en-US") : targetNormalized;
  if (!compareTarget.startsWith(`${compareRoot}/`)) return null;
  return targetNormalized.slice(rootPrefix.length + 1);
}

/** 格式化 `#L12` 或 `#L12-20` 紧凑行号徽标。 */
export function formatFileReferenceLineBadge(startLine?: number, endLine?: number): string | null {
  if (startLine === undefined || !Number.isSafeInteger(startLine) || startLine < 1) return null;
  const resolvedEnd = endLine !== undefined && Number.isSafeInteger(endLine) && endLine >= startLine
    ? endLine
    : startLine;
  return resolvedEnd === startLine ? `#L${startLine}` : `#L${startLine}-${resolvedEnd}`;
}

/** 判断一个 Markdown 链接是否是本地文件/代码链接，而非外部网页或系统协议。 */
export function isLocalFileReferenceHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  if (/^(?:https?|mailto|artifact|codeblock|task|message|javascript|data|vbscript|sandbox|blob):/iu.test(trimmed)) {
    return false;
  }
  if (/^file:\/\/\//iu.test(trimmed) || /^[a-z]:[\\/]/iu.test(trimmed)) return true;
  if (trimmed.startsWith("//") || trimmed.startsWith("\\\\")) return false;
  return !/^[a-z][a-z\d+.-]*:/iu.test(trimmed);
}

/**
 * 解析 Markdown 工作区文件引用，兼容相对路径、`file:///` 与项目内绝对路径，
 * 并提取 `#L起-止`、`:行号`、`#标题`、`#^块ID` 等定位目标。
 */
export function parseWorkspaceFileReference(
  href: string,
  projectRootPath?: string | null,
): ParsedWorkspaceFileReference | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#") || !isLocalFileReferenceHref(trimmed)) return null;

  const { rawPath, fragment: rawFragment } = splitFragmentAndQuery(trimmed);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decodedPath.includes("\u0000")) return null;
  decodedPath = decodedPath.replaceAll("\\", "/");
  if (!decodedPath || decodedPath.startsWith("//")) return null;

  const colonResult = stripTrailingColonLineRange(decodedPath);
  decodedPath = colonResult.path;

  let relativePath: string | null;
  const fromFileUrl = fileUrlToFilesystemPath(decodedPath);
  if (fromFileUrl !== null) {
    if (!projectRootPath) return null;
    relativePath = stripProjectRootPrefix(fromFileUrl, projectRootPath);
  } else if (decodedPath.startsWith("/") || /^[a-z]:\//iu.test(decodedPath)) {
    if (!projectRootPath) return null;
    relativePath = stripProjectRootPrefix(decodedPath, projectRootPath);
  } else {
    if (/^[a-z][a-z\d+.-]*:/iu.test(decodedPath)) return null;
    relativePath = normalizePath(decodedPath);
  }

  if (relativePath === null || /^[a-z][a-z\d+.-]*:/iu.test(relativePath)) return null;
  const parsedPath = relativeProjectPathSchema.safeParse(relativePath);
  if (!parsedPath.success || parsedPath.data.length === 0) return null;

  let decodedFragment: string | undefined;
  if (rawFragment !== undefined) {
    try {
      decodedFragment = `#${decodeURIComponent(rawFragment)}`;
    } catch {
      decodedFragment = `#${rawFragment}`;
    }
  }

  const fragmentLineRange = decodedFragment === undefined
    ? null
    : parseLineRangeFragment(decodedFragment);

  if (fragmentLineRange !== null) {
    return {
      path: parsedPath.data,
      fragment: decodedFragment!,
      startLine: fragmentLineRange.startLine,
      endLine: fragmentLineRange.endLine,
    };
  }

  if (colonResult.startLine !== undefined) {
    const badge = formatFileReferenceLineBadge(colonResult.startLine, colonResult.endLine);
    return {
      path: parsedPath.data,
      ...(badge === null ? {} : { fragment: badge }),
      startLine: colonResult.startLine,
      endLine: colonResult.endLine ?? colonResult.startLine,
    };
  }

  return decodedFragment === undefined
    ? { path: parsedPath.data }
    : { path: parsedPath.data, fragment: decodedFragment };
}

/** Resolve local Markdown links inside the current workspace before invoking its file port. */
export function resolveWorkspaceFileLink(href: string): string | null {
  let path: string;
  try { path = decodeURIComponent(href.trim().split(/[?#]/u)[0] ?? ""); }
  catch { return null; }
  path = path.replaceAll("\\", "/");
  if (!path || path.startsWith("/") || /^[a-z][a-z\d+.-]*:/iu.test(path) || path.includes("\u0000")) return null;
  const normalized = normalizePath(path);
  if (normalized === null || /^[a-z][a-z\d+.-]*:/iu.test(normalized)) return null;
  const parsed = relativeProjectPathSchema.safeParse(normalized);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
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
