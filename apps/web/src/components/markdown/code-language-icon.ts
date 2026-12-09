import type { IconThemeId } from "@agent/protocol";

import { fileTypeIconMarkup } from "@/shared/ui/file-type-icon-data.js";

const LANGUAGE_ALIASES: Readonly<Record<string, { label: string; path: string }>> = {
  astro: { label: "ASTRO", path: "code.astro" },
  bash: { label: "BASH", path: "code.sh" },
  bat: { label: "BAT", path: "code.bat" },
  batch: { label: "BATCH", path: "code.bat" },
  c: { label: "C", path: "code.c" },
  "c#": { label: "C#", path: "code.cs" },
  "c++": { label: "C++", path: "code.cpp" },
  cfg: { label: "CFG", path: "code.ini" },
  cjs: { label: "CJS", path: "code.cjs" },
  cmd: { label: "CMD", path: "code.cmd" },
  conf: { label: "CONF", path: "code.ini" },
  cpp: { label: "C++", path: "code.cpp" },
  cs: { label: "C#", path: "code.cs" },
  csharp: { label: "C#", path: "code.cs" },
  css: { label: "CSS", path: "code.css" },
  cts: { label: "CTS", path: "code.cts" },
  dart: { label: "DART", path: "code.dart" },
  diff: { label: "DIFF", path: ".gitignore" },
  docker: { label: "DOCKER", path: "Dockerfile" },
  dockerfile: { label: "DOCKERFILE", path: "Dockerfile" },
  dotenv: { label: "ENV", path: ".env" },
  env: { label: "ENV", path: ".env" },
  git: { label: "GIT", path: ".gitignore" },
  go: { label: "GO", path: "code.go" },
  golang: { label: "GO", path: "code.go" },
  gql: { label: "GRAPHQL", path: "code.graphql" },
  graphql: { label: "GRAPHQL", path: "code.graphql" },
  h: { label: "C", path: "code.h" },
  hpp: { label: "C++", path: "code.hpp" },
  htm: { label: "HTML", path: "code.htm" },
  html: { label: "HTML", path: "code.html" },
  ini: { label: "INI", path: "code.ini" },
  java: { label: "JAVA", path: "Code.java" },
  javascript: { label: "JAVASCRIPT", path: "code.js" },
  js: { label: "JAVASCRIPT", path: "code.js" },
  json: { label: "JSON", path: "code.json" },
  jsonc: { label: "JSONC", path: "code.jsonc" },
  jsx: { label: "JSX", path: "code.jsx" },
  kotlin: { label: "KOTLIN", path: "code.kt" },
  kt: { label: "KOTLIN", path: "code.kt" },
  less: { label: "LESS", path: "code.less" },
  log: { label: "LOG", path: "code.log" },
  lua: { label: "LUA", path: "code.lua" },
  markdown: { label: "MARKDOWN", path: "code.md" },
  md: { label: "MARKDOWN", path: "code.md" },
  mdx: { label: "MDX", path: "code.mdx" },
  mjs: { label: "MJS", path: "code.mjs" },
  mts: { label: "MTS", path: "code.mts" },
  mysql: { label: "SQL", path: "code.sql" },
  patch: { label: "PATCH", path: ".gitignore" },
  pgsql: { label: "SQL", path: "code.sql" },
  php: { label: "PHP", path: "code.php" },
  plaintext: { label: "TEXT", path: "code.txt" },
  postgresql: { label: "SQL", path: "code.sql" },
  powershell: { label: "POWERSHELL", path: "code.ps1" },
  prisma: { label: "PRISMA", path: "code.prisma" },
  properties: { label: "PROPERTIES", path: "code.properties" },
  proto: { label: "PROTO", path: "code.proto" },
  protobuf: { label: "PROTOBUF", path: "code.proto" },
  ps: { label: "POWERSHELL", path: "code.ps1" },
  ps1: { label: "POWERSHELL", path: "code.ps1" },
  pwsh: { label: "POWERSHELL", path: "code.ps1" },
  py: { label: "PYTHON", path: "code.py" },
  python: { label: "PYTHON", path: "code.py" },
  rb: { label: "RUBY", path: "code.rb" },
  react: { label: "REACT", path: "code.tsx" },
  rs: { label: "RUST", path: "code.rs" },
  ruby: { label: "RUBY", path: "code.rb" },
  rust: { label: "RUST", path: "code.rs" },
  sass: { label: "SASS", path: "code.sass" },
  scala: { label: "SCALA", path: "code.scala" },
  scss: { label: "SCSS", path: "code.scss" },
  sh: { label: "SH", path: "code.sh" },
  shell: { label: "SHELL", path: "code.sh" },
  sql: { label: "SQL", path: "code.sql" },
  sqlite: { label: "SQLITE", path: "code.sqlite" },
  svelte: { label: "SVELTE", path: "code.svelte" },
  svg: { label: "SVG", path: "code.svg" },
  swift: { label: "SWIFT", path: "code.swift" },
  terraform: { label: "TERRAFORM", path: "code.tf" },
  text: { label: "TEXT", path: "code.txt" },
  tf: { label: "TERRAFORM", path: "code.tf" },
  toml: { label: "TOML", path: "code.toml" },
  ts: { label: "TYPESCRIPT", path: "code.ts" },
  tsx: { label: "TSX", path: "code.tsx" },
  txt: { label: "TEXT", path: "code.txt" },
  typescript: { label: "TYPESCRIPT", path: "code.ts" },
  vue: { label: "VUE", path: "code.vue" },
  xml: { label: "XML", path: "code.xml" },
  yaml: { label: "YAML", path: "code.yaml" },
  yml: { label: "YAML", path: "code.yml" },
  zsh: { label: "ZSH", path: "code.zsh" },
};

const MERMAID_ICON_MARKUP =
  '<svg aria-hidden="true" class="agent-markdown__code-icon" height="16" viewBox="0 0 16 16" width="16">'
  + '<path d="M4 5.5H7.2M8.8 10.5H12M5.5 7.2V10.5H7.2M10.5 5.5V8.8" fill="none" stroke="#94a3b8" stroke-linecap="round" stroke-width="1.35"/>'
  + '<rect x="1.5" y="2.5" width="4.5" height="4.5" rx="1.2" fill="#ec4899"/>'
  + '<rect x="10" y="2.5" width="4.5" height="4.5" rx="1.2" fill="#8b5cf6"/>'
  + '<rect x="10" y="9" width="4.5" height="4.5" rx="1.2" fill="#06b6d4"/>'
  + '<rect x="5.8" y="9" width="3.8" height="3.8" rx="1" fill="#3b82f6"/>'
  + "</svg>";

/** Resolves an uppercase code block header label and colorful language icon SVG markup. */
export function resolveCodeLanguagePresentation(
  language: string,
  iconThemeId: IconThemeId = "default",
): { iconMarkup: string; label: string } {
  const normalized = language.trim().toLowerCase() || "text";
  if (normalized === "mermaid") {
    return { iconMarkup: MERMAID_ICON_MARKUP, label: "MERMAID" };
  }
  const matched = LANGUAGE_ALIASES[normalized];
  if (matched !== undefined) {
    return {
      iconMarkup: fileTypeIconMarkup(matched.path, 16, iconThemeId),
      label: matched.label,
    };
  }
  return {
    iconMarkup: fileTypeIconMarkup(`code.${normalized}`, 16, iconThemeId),
    label: normalized.toUpperCase(),
  };
}
