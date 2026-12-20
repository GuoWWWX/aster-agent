import defaultFile from "@iconify-icons/vscode-icons/default-file";
import fileTypeAstro from "@iconify-icons/vscode-icons/file-type-astro";
import fileTypeAudio from "@iconify-icons/vscode-icons/file-type-audio";
import fileTypeBat from "@iconify-icons/vscode-icons/file-type-bat";
import fileTypeC3 from "@iconify-icons/vscode-icons/file-type-c3";
import fileTypeCpp3 from "@iconify-icons/vscode-icons/file-type-cpp3";
import fileTypeCsharp2 from "@iconify-icons/vscode-icons/file-type-csharp2";
import fileTypeCss from "@iconify-icons/vscode-icons/file-type-css";
import fileTypeDartlang from "@iconify-icons/vscode-icons/file-type-dartlang";
import fileTypeDocker from "@iconify-icons/vscode-icons/file-type-docker";
import fileTypeDotenv from "@iconify-icons/vscode-icons/file-type-dotenv";
import fileTypeExcel from "@iconify-icons/vscode-icons/file-type-excel";
import fileTypeExcel2 from "@iconify-icons/vscode-icons/file-type-excel2";
import fileTypeGit from "@iconify-icons/vscode-icons/file-type-git";
import fileTypeGoGopher from "@iconify-icons/vscode-icons/file-type-go-gopher";
import fileTypeGraphql from "@iconify-icons/vscode-icons/file-type-graphql";
import fileTypeHtml from "@iconify-icons/vscode-icons/file-type-html";
import fileTypeImage from "@iconify-icons/vscode-icons/file-type-image";
import fileTypeIni from "@iconify-icons/vscode-icons/file-type-ini";
import fileTypeJsOfficial from "@iconify-icons/vscode-icons/file-type-js-official";
import fileTypeJson from "@iconify-icons/vscode-icons/file-type-json";
import fileTypeKotlin from "@iconify-icons/vscode-icons/file-type-kotlin";
import fileTypeLess from "@iconify-icons/vscode-icons/file-type-less";
import fileTypeLicense from "@iconify-icons/vscode-icons/file-type-license";
import fileTypeLightRust from "@iconify-icons/vscode-icons/file-type-light-rust";
import fileTypeLog from "@iconify-icons/vscode-icons/file-type-log";
import fileTypeLua from "@iconify-icons/vscode-icons/file-type-lua";
import fileTypeMarkdown from "@iconify-icons/vscode-icons/file-type-markdown";
import fileTypeMdx from "@iconify-icons/vscode-icons/file-type-mdx";
import fileTypeNpm from "@iconify-icons/vscode-icons/file-type-npm";
import fileTypePdf2 from "@iconify-icons/vscode-icons/file-type-pdf2";
import fileTypePhp3 from "@iconify-icons/vscode-icons/file-type-php3";
import fileTypePowerpoint from "@iconify-icons/vscode-icons/file-type-powerpoint";
import fileTypePowerpoint2 from "@iconify-icons/vscode-icons/file-type-powerpoint2";
import fileTypePowershell from "@iconify-icons/vscode-icons/file-type-powershell";
import fileTypePrisma from "@iconify-icons/vscode-icons/file-type-prisma";
import fileTypeProtobuf from "@iconify-icons/vscode-icons/file-type-protobuf";
import fileTypePython from "@iconify-icons/vscode-icons/file-type-python";
import fileTypeReactjs from "@iconify-icons/vscode-icons/file-type-reactjs";
import fileTypeReactts from "@iconify-icons/vscode-icons/file-type-reactts";
import fileTypeRuby from "@iconify-icons/vscode-icons/file-type-ruby";
import fileTypeScala from "@iconify-icons/vscode-icons/file-type-scala";
import fileTypeScss from "@iconify-icons/vscode-icons/file-type-scss";
import fileTypeShell from "@iconify-icons/vscode-icons/file-type-shell";
import fileTypeSql from "@iconify-icons/vscode-icons/file-type-sql";
import fileTypeSqlite from "@iconify-icons/vscode-icons/file-type-sqlite";
import fileTypeSvelte from "@iconify-icons/vscode-icons/file-type-svelte";
import fileTypeSwift from "@iconify-icons/vscode-icons/file-type-swift";
import fileTypeTerraform from "@iconify-icons/vscode-icons/file-type-terraform";
import fileTypeText from "@iconify-icons/vscode-icons/file-type-text";
import fileTypeToml from "@iconify-icons/vscode-icons/file-type-toml";
import fileTypeTsconfigOfficial from "@iconify-icons/vscode-icons/file-type-tsconfig-official";
import fileTypeTypescriptOfficial from "@iconify-icons/vscode-icons/file-type-typescript-official";
import fileTypeVideo from "@iconify-icons/vscode-icons/file-type-video";
import fileTypeVue from "@iconify-icons/vscode-icons/file-type-vue";
import fileTypeWord from "@iconify-icons/vscode-icons/file-type-word";
import fileTypeWord2 from "@iconify-icons/vscode-icons/file-type-word2";
import fileTypeXml from "@iconify-icons/vscode-icons/file-type-xml";
import fileTypeYaml from "@iconify-icons/vscode-icons/file-type-yaml";
import fileTypeZip from "@iconify-icons/vscode-icons/file-type-zip";
import type { IconifyIcon } from "@iconify/react";

export type VscodeFileIconEntry = {
  readonly icon: IconifyIcon;
  readonly kind: string;
  readonly documentKind?: "md" | "mdx" | "pdf" | "txt";
  readonly officeVariant?: "outline" | "solid";
};

const BRIGHT_MD_ICON: IconifyIcon = {
  ...fileTypeMarkdown,
  body: fileTypeMarkdown.body.replaceAll("#755838", "#38bdf8"),
};
const BRIGHT_TXT_ICON: IconifyIcon = {
  ...fileTypeText,
  body: fileTypeText.body.replaceAll("#829ec2", "#60a5fa"),
};
const CRISP_PDF_ICON: IconifyIcon = {
  ...fileTypePdf2,
  body: fileTypePdf2.body.replaceAll("#dd2025", "#dc2626"),
};
const ORANGE_RUST_ICON: IconifyIcon = {
  ...fileTypeLightRust,
  body: fileTypeLightRust.body.replaceAll("#050505", "#f97316"),
};
const BRIGHT_AUDIO_ICON: IconifyIcon = {
  ...fileTypeAudio,
  body: fileTypeAudio.body.replaceAll("#00007f", "#ec4899"),
};
const AMBER_TOML_ICON: IconifyIcon = {
  ...fileTypeToml,
  body: fileTypeToml.body.replaceAll("#7f7f7f", "#f59e0b"),
};

const IMAGE_ENTRY: VscodeFileIconEntry = { icon: fileTypeImage, kind: "image" };
const AUDIO_ENTRY: VscodeFileIconEntry = { icon: BRIGHT_AUDIO_ICON, kind: "audio" };
const VIDEO_ENTRY: VscodeFileIconEntry = { icon: fileTypeVideo, kind: "video" };
const ARCHIVE_ENTRY: VscodeFileIconEntry = { icon: fileTypeZip, kind: "zip" };
const WORD_SOLID_ENTRY: VscodeFileIconEntry = { icon: fileTypeWord, kind: "word", officeVariant: "solid" };
const WORD_OUTLINE_ENTRY: VscodeFileIconEntry = { icon: fileTypeWord2, kind: "word-legacy", officeVariant: "outline" };
const EXCEL_SOLID_ENTRY: VscodeFileIconEntry = { icon: fileTypeExcel, kind: "excel", officeVariant: "solid" };
const EXCEL_OUTLINE_ENTRY: VscodeFileIconEntry = { icon: fileTypeExcel2, kind: "excel-legacy", officeVariant: "outline" };
const PPT_SOLID_ENTRY: VscodeFileIconEntry = { icon: fileTypePowerpoint, kind: "ppt", officeVariant: "solid" };
const PPT_OUTLINE_ENTRY: VscodeFileIconEntry = { icon: fileTypePowerpoint2, kind: "ppt-legacy", officeVariant: "outline" };

const EXTENSION_ENTRIES: Readonly<Record<string, VscodeFileIconEntry>> = {
  "7z": ARCHIVE_ENTRY,
  aac: AUDIO_ENTRY,
  astro: { icon: fileTypeAstro, kind: "astro" },
  avi: VIDEO_ENTRY,
  avif: IMAGE_ENTRY,
  bash: { icon: fileTypeShell, kind: "sh" },
  bat: { icon: fileTypeBat, kind: "bat" },
  bmp: IMAGE_ENTRY,
  bz2: ARCHIVE_ENTRY,
  c: { icon: fileTypeC3, kind: "c" },
  cc: { icon: fileTypeCpp3, kind: "cpp" },
  cfg: { icon: fileTypeIni, kind: "ini" },
  cjs: { icon: fileTypeJsOfficial, kind: "js" },
  cmd: { icon: fileTypeBat, kind: "bat" },
  conf: { icon: fileTypeIni, kind: "ini" },
  cpp: { icon: fileTypeCpp3, kind: "cpp" },
  cs: { icon: fileTypeCsharp2, kind: "cs" },
  css: { icon: fileTypeCss, kind: "css" },
  csv: EXCEL_OUTLINE_ENTRY,
  cts: { icon: fileTypeTypescriptOfficial, kind: "ts" },
  cxx: { icon: fileTypeCpp3, kind: "cpp" },
  dart: { icon: fileTypeDartlang, kind: "dart" },
  db: { icon: fileTypeSqlite, kind: "sqlite" },
  doc: WORD_OUTLINE_ENTRY,
  docm: WORD_SOLID_ENTRY,
  docx: WORD_SOLID_ENTRY,
  dot: WORD_OUTLINE_ENTRY,
  dotm: WORD_SOLID_ENTRY,
  dotx: WORD_SOLID_ENTRY,
  env: { icon: fileTypeDotenv, kind: "dotenv" },
  flac: AUDIO_ENTRY,
  gif: IMAGE_ENTRY,
  go: { icon: fileTypeGoGopher, kind: "go" },
  gql: { icon: fileTypeGraphql, kind: "graphql" },
  graphql: { icon: fileTypeGraphql, kind: "graphql" },
  gz: ARCHIVE_ENTRY,
  h: { icon: fileTypeC3, kind: "c" },
  hh: { icon: fileTypeCpp3, kind: "cpp" },
  hpp: { icon: fileTypeCpp3, kind: "cpp" },
  htm: { icon: fileTypeHtml, kind: "html" },
  html: { icon: fileTypeHtml, kind: "html" },
  hxx: { icon: fileTypeCpp3, kind: "cpp" },
  ico: IMAGE_ENTRY,
  ini: { icon: fileTypeIni, kind: "ini" },
  jpeg: IMAGE_ENTRY,
  jpg: IMAGE_ENTRY,
  js: { icon: fileTypeJsOfficial, kind: "js" },
  json: { icon: fileTypeJson, kind: "json" },
  jsonc: { icon: fileTypeJson, kind: "json" },
  jsx: { icon: fileTypeReactjs, kind: "jsx" },
  kt: { icon: fileTypeKotlin, kind: "kt" },
  kts: { icon: fileTypeKotlin, kind: "kt" },
  less: { icon: fileTypeLess, kind: "less" },
  log: { icon: fileTypeLog, kind: "log" },
  lua: { icon: fileTypeLua, kind: "lua" },
  m4a: AUDIO_ENTRY,
  md: { documentKind: "md", icon: BRIGHT_MD_ICON, kind: "md" },
  mdx: { documentKind: "mdx", icon: fileTypeMdx, kind: "mdx" },
  mjs: { icon: fileTypeJsOfficial, kind: "js" },
  mkv: VIDEO_ENTRY,
  mov: VIDEO_ENTRY,
  mp3: AUDIO_ENTRY,
  mp4: VIDEO_ENTRY,
  mts: { icon: fileTypeTypescriptOfficial, kind: "ts" },
  ogg: AUDIO_ENTRY,
  pdf: { documentKind: "pdf", icon: CRISP_PDF_ICON, kind: "pdf" },
  php: { icon: fileTypePhp3, kind: "php" },
  png: IMAGE_ENTRY,
  pot: PPT_OUTLINE_ENTRY,
  potm: PPT_SOLID_ENTRY,
  potx: PPT_SOLID_ENTRY,
  pps: PPT_OUTLINE_ENTRY,
  ppsm: PPT_SOLID_ENTRY,
  ppsx: PPT_SOLID_ENTRY,
  ppt: PPT_OUTLINE_ENTRY,
  pptm: PPT_SOLID_ENTRY,
  pptx: PPT_SOLID_ENTRY,
  prisma: { icon: fileTypePrisma, kind: "prisma" },
  properties: { icon: fileTypeIni, kind: "ini" },
  proto: { icon: fileTypeProtobuf, kind: "proto" },
  ps1: { icon: fileTypePowershell, kind: "ps1" },
  psd1: { icon: fileTypePowershell, kind: "ps1" },
  psm1: { icon: fileTypePowershell, kind: "ps1" },
  py: { icon: fileTypePython, kind: "py" },
  pyi: { icon: fileTypePython, kind: "py" },
  pyw: { icon: fileTypePython, kind: "py" },
  rar: ARCHIVE_ENTRY,
  rb: { icon: fileTypeRuby, kind: "rb" },
  rs: { icon: ORANGE_RUST_ICON, kind: "rs" },
  rtf: WORD_OUTLINE_ENTRY,
  sass: { icon: fileTypeScss, kind: "scss" },
  scala: { icon: fileTypeScala, kind: "scala" },
  scss: { icon: fileTypeScss, kind: "scss" },
  sh: { icon: fileTypeShell, kind: "sh" },
  sql: { icon: fileTypeSql, kind: "sql" },
  sqlite: { icon: fileTypeSqlite, kind: "sqlite" },
  sqlite3: { icon: fileTypeSqlite, kind: "sqlite" },
  svelte: { icon: fileTypeSvelte, kind: "svelte" },
  svg: IMAGE_ENTRY,
  swift: { icon: fileTypeSwift, kind: "swift" },
  tar: ARCHIVE_ENTRY,
  tf: { icon: fileTypeTerraform, kind: "tf" },
  tfvars: { icon: fileTypeTerraform, kind: "tf" },
  tgz: ARCHIVE_ENTRY,
  toml: { icon: AMBER_TOML_ICON, kind: "toml" },
  ts: { icon: fileTypeTypescriptOfficial, kind: "ts" },
  tsv: EXCEL_OUTLINE_ENTRY,
  tsx: { icon: fileTypeReactts, kind: "tsx" },
  txt: { documentKind: "txt", icon: BRIGHT_TXT_ICON, kind: "txt" },
  vue: { icon: fileTypeVue, kind: "vue" },
  wav: AUDIO_ENTRY,
  webm: VIDEO_ENTRY,
  webp: IMAGE_ENTRY,
  xls: EXCEL_OUTLINE_ENTRY,
  xlsb: EXCEL_SOLID_ENTRY,
  xlsm: EXCEL_SOLID_ENTRY,
  xlsx: EXCEL_SOLID_ENTRY,
  xml: { icon: fileTypeXml, kind: "xml" },
  xz: ARCHIVE_ENTRY,
  yaml: { icon: fileTypeYaml, kind: "yaml" },
  yml: { icon: fileTypeYaml, kind: "yaml" },
  zip: ARCHIVE_ENTRY,
  zsh: { icon: fileTypeShell, kind: "sh" },
};

const DEFAULT_ENTRY: VscodeFileIconEntry = { icon: defaultFile, kind: "default" };
const GIT_FILES = new Set([".gitignore", ".gitattributes", ".gitmodules"]);
const NPM_FILES = new Set(["package.json", "package-lock.json"]);

function normalizedFileName(path: string): string {
  const cleanPath = path.split(/[?#]/u, 1)[0] ?? path;
  return cleanPath.replaceAll("\\", "/").split("/").at(-1)?.toLocaleLowerCase("en-US") ?? "";
}

function fileExtension(name: string): string {
  const dotIndex = name.lastIndexOf(".");
  return dotIndex > 0 ? name.slice(dotIndex + 1) : "";
}

function resolveSpecialVscodeEntry(name: string, extension: string): VscodeFileIconEntry | null {
  if (GIT_FILES.has(name)) return { icon: fileTypeGit, kind: "git" };
  if (/^dockerfile(?:\..+)?$/u.test(name) || extension === "dockerfile") return { icon: fileTypeDocker, kind: "docker" };
  if (name === ".env" || name.startsWith(".env.")) return { icon: fileTypeDotenv, kind: "dotenv" };
  if (NPM_FILES.has(name)) return { icon: fileTypeNpm, kind: "npm" };
  if (name === "tsconfig.json" || /^tsconfig\..+\.json$/u.test(name)) return { icon: fileTypeTsconfigOfficial, kind: "tsconfig" };
  if (/^license(?:\.[^.]+)?$/u.test(name)) return { icon: fileTypeLicense, kind: "license" };
  return null;
}

/** Resolves a multicolor VS Code icon entry for a file path or filename. */
export function resolveVscodeFileIcon(path: string): VscodeFileIconEntry {
  const name = normalizedFileName(path);
  const extension = fileExtension(name);
  return resolveSpecialVscodeEntry(name, extension) ?? EXTENSION_ENTRIES[extension] ?? DEFAULT_ENTRY;
}

/** Returns true when a path uses a recognized extension or special project filename. */
export function hasRecognizedVscodeFileType(path: string): boolean {
  const name = normalizedFileName(path);
  const extension = fileExtension(name);
  if (extension === "java" || extension === "class") return true;
  return resolveSpecialVscodeEntry(name, extension) !== null || Object.hasOwn(EXTENSION_ENTRIES, extension);
}

/** Serializes a multicolor VS Code file icon SVG for Markdown links and static markup tests. */
export function renderVscodeFileIconSvg(
  path: string,
  size: number,
  iconTheme: "default" | "classic",
  className?: string,
): string {
  const resolved = resolveVscodeFileIcon(path);
  const width = resolved.icon.width ?? 32;
  const height = resolved.icon.height ?? 32;
  const groupAttrs = [`data-file-icon-kind="${resolved.kind}"`, `data-icon-theme="${iconTheme}"`];
  if (resolved.documentKind !== undefined) groupAttrs.push(`data-document-kind="${resolved.documentKind}"`);
  if (resolved.officeVariant !== undefined) groupAttrs.push(`data-office-variant="${resolved.officeVariant}"`);
  const classAttr = className ? ` class="${className}"` : "";
  return `<svg aria-hidden="true"${classAttr} data-icon-styled="true" height="${size}" viewBox="0 0 ${width} ${height}" width="${size}"><g ${groupAttrs.join(" ")}>${resolved.icon.body}</g></svg>`;
}
