import type { IconThemeId, JavaDeclarationKind } from "@agent/protocol";

import { renderIdeaFileIconBody, type FileIconKind } from "./idea-file-icons.js";
import { hasRecognizedVscodeFileType, renderVscodeFileIconSvg } from "./vscode-file-icons.js";

const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "ico",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
]);

function normalizedFileName(path: string): string {
  const cleanPath = path.split(/[?#]/u, 1)[0] ?? path;
  return cleanPath.replaceAll("\\", "/").split("/").at(-1)?.toLocaleLowerCase("en-US") ?? "";
}

function fileIconKindForPath(path: string): FileIconKind {
  const name = normalizedFileName(path);
  const extension = name.split(".").at(-1) ?? "";

  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (name === ".gitignore") return "git";
  if (name === "dockerfile" || extension === "dockerfile") return "docker";

  switch (extension) {
    case "md":
      return "md";
    case "mdx":
      return "mdx";
    case "json":
    case "jsonc":
      return "json";
    case "js":
    case "mjs":
    case "cjs":
      return "js";
    case "jsx":
      return "jsx";
    case "ts":
    case "mts":
    case "cts":
      return "ts";
    case "tsx":
      return "tsx";
    case "css":
    case "scss":
    case "sass":
    case "less":
      return "css";
    case "html":
    case "htm":
      return "html";
    case "vue":
      return "vue";
    case "yaml":
    case "yml":
    case "toml":
      return "yaml";
    case "xml":
      return "xml";
    case "py":
    case "pyw":
    case "pyi":
      return "py";
    case "rs":
      return "rs";
    case "sh":
    case "bash":
    case "zsh":
    case "ps1":
      return "sh";
    case "sql":
      return "sql";
    case "txt":
      return "txt";
    case "pdf":
      return "pdf";
    case "docm":
    case "docx":
    case "dotm":
    case "dotx":
      return "word";
    case "doc":
    case "dot":
    case "rtf":
      return "word-legacy";
    case "xlsb":
    case "xlsm":
    case "xlsx":
      return "excel";
    case "csv":
    case "tsv":
    case "xls":
      return "excel-legacy";
    case "potm":
    case "potx":
    case "ppsm":
    case "ppsx":
    case "pptm":
    case "pptx":
      return "ppt";
    case "pot":
    case "pps":
    case "ppt":
      return "ppt-legacy";
    default:
      return "default";
  }
}

function javaPresentation(javaDeclarationKind?: JavaDeclarationKind) {
  return {
    annotation: { color: "#b7791f", label: "A" },
    class: { color: "#548af7", label: "C" },
    enum: { color: "#d97706", label: "E" },
    interface: { color: "#57965c", label: "I" },
    record: { color: "#9b6bff", label: "R" },
  }[javaDeclarationKind ?? "class"];
}

export function fileTypeIconPresentation(path: string, javaDeclarationKind?: JavaDeclarationKind) {
  const extension = normalizedFileName(path).split(".").at(-1) ?? "";
  if (extension === "java" || extension === "class") {
    const kind = extension === "class" ? "class" : javaDeclarationKind;
    return { kind: "java" as const, ...javaPresentation(kind) };
  }
  return { iconKind: fileIconKindForPath(path), kind: "svg" as const };
}

export function isRecognizedFileTypePath(path: string): boolean {
  return hasRecognizedVscodeFileType(path);
}

export function fileTypeIconMarkup(
  path: string,
  size = 16,
  iconTheme: IconThemeId = "default",
): string {
  const presentation = fileTypeIconPresentation(path);
  if (presentation.kind === "java") {
    return `<svg aria-hidden="true" class="agent-markdown__file-icon agent-markdown__file-icon--java" data-icon-theme="${iconTheme}" height="${size}" viewBox="0 0 16 16" width="${size}"><circle cx="8" cy="8" fill="none" r="6.5" stroke="${presentation.color}" stroke-width="1.5"/><text dominant-baseline="central" fill="${presentation.color}" font-family="Arial, sans-serif" font-size="8.5" font-weight="700" text-anchor="middle" x="8" y="8">${presentation.label}</text></svg>`;
  }

  if (iconTheme === "default" || iconTheme === "classic") {
    return renderVscodeFileIconSvg(path, size, iconTheme, "agent-markdown__file-icon");
  }

  return `<svg aria-hidden="true" class="agent-markdown__file-icon" data-icon-styled="${iconTheme === "minimal" ? "false" : "true"}" height="${size}" viewBox="0 0 16 16" width="${size}">${renderIdeaFileIconBody(presentation.iconKind, iconTheme)}</svg>`;
}
