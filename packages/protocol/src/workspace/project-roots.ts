export const MULTI_ROOT_VIRTUAL_PREFIX = "@roots";
const MULTI_ROOT_PATH_PATTERN = /^@roots\/(\d+)(?:\/(.*))?$/u;

export type ProjectRootsLike = {
  rootPath: string;
  rootPaths?: readonly string[] | undefined;
};

export type ParsedMultiRootPath = {
  innerPath: string;
  isVirtualRoot: boolean;
  rootIndex: number;
};

function trimRootPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "/" || /^[a-z]:[\\/]?$/iu.test(trimmed)) {
    return trimmed.length === 2 ? `${trimmed}\\` : trimmed;
  }
  return trimmed.replace(/[\\/]+$/u, "");
}

function rootComparisonKey(value: string): string {
  const trimmed = trimRootPath(value);
  return /^[a-z]:[\\/]/iu.test(trimmed) || trimmed.startsWith("\\\\")
    ? trimmed.replaceAll("/", "\\").toLocaleLowerCase("en-US")
    : trimmed;
}

/** Returns the ordered, deduplicated directory list with `rootPath` always first. */
export function getProjectRootPaths(project: ProjectRootsLike): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const candidates = [project.rootPath, ...(project.rootPaths ?? [])];
  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) continue;
    const key = rootComparisonKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result.length > 0 ? result : [project.rootPath.trim()];
}

export function isMultiRootProject(project: ProjectRootsLike): boolean {
  return getProjectRootPaths(project).length > 1;
}

/** Derives the default project name from the last folder segment of the first directory. */
export function deriveDefaultProjectName(firstRootPath: string): string {
  const trimmed = firstRootPath.trim();
  if (trimmed.length === 0) return "";
  const withoutTrailing = trimmed.replace(/[\\/]+$/u, "");
  if (withoutTrailing.length === 0) return trimmed;
  const segments = withoutTrailing.split(/[\\/]/u).filter((segment) => segment.length > 0);
  return segments.at(-1) ?? trimmed;
}

export function formatMultiRootVirtualPath(rootIndex: number, innerPath = ""): string {
  const cleanInner = innerPath.replace(/^\/+/u, "");
  return cleanInner.length === 0
    ? `${MULTI_ROOT_VIRTUAL_PREFIX}/${rootIndex}`
    : `${MULTI_ROOT_VIRTUAL_PREFIX}/${rootIndex}/${cleanInner}`;
}

export function parseMultiRootPath(rootCount: number, relativePath: string): ParsedMultiRootPath {
  if (rootCount > 1) {
    const match = MULTI_ROOT_PATH_PATTERN.exec(relativePath);
    if (match !== null) {
      const rootIndex = Number(match[1]);
      if (Number.isSafeInteger(rootIndex) && rootIndex >= 0 && rootIndex < rootCount) {
        return {
          innerPath: match[2] ?? "",
          isVirtualRoot: true,
          rootIndex,
        };
      }
    }
  }
  return {
    innerPath: relativePath,
    isVirtualRoot: false,
    rootIndex: 0,
  };
}

export function isVirtualRootDirectory(rootCount: number, relativePath: string): boolean {
  const parsed = parseMultiRootPath(rootCount, relativePath);
  return parsed.isVirtualRoot && parsed.innerPath.length === 0;
}

/** Computes display labels for top-level roots, disambiguating identical basenames. */
export function buildProjectRootDisplayNames(rootPaths: readonly string[]): string[] {
  const basenames = rootPaths.map((rootPath) => deriveDefaultProjectName(rootPath) || rootPath);
  const counts = new Map<string, number>();
  for (const name of basenames) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return basenames.map((name) => {
    if ((counts.get(name) ?? 0) <= 1) return name;
    const occurrence = (seen.get(name) ?? 0) + 1;
    seen.set(name, occurrence);
    return `${name} (${occurrence})`;
  });
}

/** Joins a project-relative (optionally `@roots/<i>/...`) path onto its owning root directory. */
export function resolveProjectEntryAbsolutePath(
  project: ProjectRootsLike | null | undefined,
  relativePath: string,
): string | null {
  if (project === null || project === undefined) return null;
  const roots = getProjectRootPaths(project);
  const parsed = parseMultiRootPath(roots.length, relativePath.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/gu, ""));
  const rootPath = roots[parsed.rootIndex]?.trim();
  if (rootPath === undefined || rootPath.length === 0) return null;
  const cleanedInner = parsed.innerPath.trim().replace(/^[\\/]+|[\\/]+$/gu, "");
  if (cleanedInner.length === 0) return rootPath;
  const separator = rootPath.includes("\\") ? "\\" : "/";
  const base = rootPath === "/" ? "" : rootPath.replace(/[\\/]+$/u, "");
  return `${base}${separator}${cleanedInner.replace(/[\\/]+/gu, separator)}`;
}
