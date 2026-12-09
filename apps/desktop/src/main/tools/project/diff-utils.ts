import { relativeProjectPathSchema } from "@agent/protocol";

export function normalizeModelUnifiedDiff(patch: string): string {
  const lines = patch.split(/\r?\n/u);
  if (lines[0]?.trim() === "*** Begin Patch") lines.shift();

  let lastContentIndex = lines.length - 1;
  while (lastContentIndex >= 0 && lines[lastContentIndex]?.trim().length === 0) {
    lastContentIndex -= 1;
  }
  if (lines[lastContentIndex]?.trim() === "*** End Patch") {
    lines.splice(lastContentIndex, 1);
  }

  const unsupportedDirective = lines.find((line) => (
    /^\*\*\* (?:Add File:|Update File:|Delete File:)/u.test(line.trim())
  ));
  if (unsupportedDirective !== undefined) {
    if (unsupportedDirective.trim().startsWith("*** Add File:")) {
      throw new Error(
        "检测到 GPT/Codex 的 *** Add File: 补丁指令；新建文件请使用 write_file。",
      );
    }
    if (unsupportedDirective.trim().startsWith("*** Delete File:")) {
      throw new Error(
        "检测到 GPT/Codex 的 *** Delete File: 补丁指令；删除文件请使用 delete_file。",
      );
    }
    throw new Error(
      "检测到 GPT/Codex 的 *** Update File: 补丁指令；请保留修改内容并改为标准 ---/+++ diff，或对整段精确替换使用 replace_in_file。",
    );
  }

  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index]?.match(
      /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/u,
    );
    if (header === null || header === undefined) continue;

    let oldLineCount = 0;
    let newLineCount = 0;
    let bodyIndex = index + 1;
    let hasInvalidBodyLine = false;
    for (; bodyIndex < lines.length; bodyIndex += 1) {
      const line = lines[bodyIndex] ?? "";
      if (line.startsWith("@@ ") || line.startsWith("--- ")) break;
      if (line.startsWith("\\ No newline at end of file")) continue;
      if (line.startsWith(" ")) {
        oldLineCount += 1;
        newLineCount += 1;
        continue;
      }
      if (line.startsWith("-")) {
        oldLineCount += 1;
        continue;
      }
      if (line.startsWith("+")) {
        newLineCount += 1;
        continue;
      }
      hasInvalidBodyLine = true;
      break;
    }

    if (!hasInvalidBodyLine) {
      lines[index] = `@@ -${header[1]},${oldLineCount} +${header[2]},${newLineCount} @@${header[3]}`;
    }
    index = bodyIndex - 1;
  }

  return lines.join("\n");
}

export function toProjectRelativePatchPath(fileName: string): string {
  const normalized = fileName.replace(/^[ab]\//, "");
  return relativeProjectPathSchema
    .refine((value) => value.length > 0, { message: "Patch file path is required." })
    .parse(normalized);
}
