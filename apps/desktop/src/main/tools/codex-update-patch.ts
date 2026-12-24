import { editProblem, lineAt, mismatchHint } from "./project/edit-diagnostics.js";

/** Single-file Update patches only; exact, unambiguous context, no fuzzy edits. */
export function parseCodexUpdatePatch(patch: string): {
  path: string;
  apply: (content: string) => string;
} | null {
  const lines = patch.replace(/\r\n/gu, "\n").trimEnd().split("\n");
  if (!lines.some((line) => line.startsWith("*** Update File:"))) return null;
  if (lines.shift() !== "*** Begin Patch" || lines.pop() !== "*** End Patch") {
    throw new Error("Update 补丁必须包含完整的 Begin/End Patch 包装。");
  }
  const target = lines.shift()?.match(/^\*\*\* Update File: (.+)$/u)?.[1];
  if (!target || lines.some((line) => line.startsWith("*** ") && line !== "*** End of File")) {
    throw new Error("apply_patch 每次只能更新一个已有文件，不支持移动、新建或删除指令。");
  }
  const hunks: { before: string[]; after: string[]; atEnd: boolean }[] = [];
  for (const line of lines) {
    if (line === "@@" || line.startsWith("@@ ")) {
      hunks.push({ before: [], after: [], atEnd: false });
      continue;
    }
    const hunk = hunks.at(-1);
    if (!hunk || hunk.atEnd) throw new Error("Update 补丁缺少 @@ 或包含无效正文。");
    if (line === "*** End of File") {
      hunk.atEnd = true;
    } else if (line.startsWith(" ")) {
      hunk.before.push(line.slice(1));
      hunk.after.push(line.slice(1));
    } else if (line.startsWith("-")) {
      hunk.before.push(line.slice(1));
    } else if (line.startsWith("+")) {
      hunk.after.push(line.slice(1));
    } else {
      throw new Error("Update 补丁正文必须以空格、+ 或 - 开头。");
    }
  }
  if (!hunks.length || hunks.some((hunk) => !hunk.before.length)) {
    throw new Error("Update 补丁需要可精确匹配的源文件上下文。");
  }
  return {
    path: target,
    apply(content) {
      const newline = content.includes("\r\n") ? "\r\n" : "\n";
      const trailingNewline = content.endsWith("\n");
      const normalized = content.replace(/\r\n/gu, "\n");
      const source = normalized.split("\n");
      if (trailingNewline) source.pop();
      const output: string[] = [];
      let cursor = 0;
      for (const [part, hunk] of hunks.entries()) {
        const fail = (detail: string) => editProblem(["patch"], `补丁第 ${part + 1}/${hunks.length} 块：${detail}`);
        let match = -1;
        for (let index = cursor; index <= source.length - hunk.before.length; index += 1) {
          if (hunk.atEnd && index + hunk.before.length !== source.length) continue;
          if (!hunk.before.every((line, offset) => source[index + offset] === line)) continue;
          if (match !== -1) throw fail(`上下文不唯一，第 ${match + 1}、${index + 1} 行都匹配。请补充相邻原文或使用 replace_in_file 的 line 限定行号。`);
          match = index;
        }
        if (match === -1) {
          const fragment = hunk.before.join("\n");
          const anchor = fragment.trim() ? normalized.indexOf(fragment) : -1;
          if (anchor >= 0) {
            const line = lineAt(normalized, anchor);
            if (line <= cursor && hunk.before.every((value, i) => source[line - 1 + i] === value)) {
              throw fail(`第 ${line} 行与前面的块顺序相反或重叠。请按原文件顺序合并或重排。`);
            }
            if (hunk.atEnd && !normalized.endsWith(fragment + (trailingNewline ? "\n" : ""))) {
              throw fail("上下文不在文件末尾，请核对 End of File 标记。");
            }
            throw fail(`第 ${line} 行仅部分匹配。片段请用 replace_in_file，多处用 edits 数组；整行补丁请核对缩进和换行。`);
          }
          throw fail(`上下文与当前文件不匹配。${mismatchHint(normalized, fragment, true)}请重新读取相关原文，长行仅改局部时优先 replace_in_file。`);
        }
        for (let index = cursor; index < match; index++) output.push(source[index]!);
        for (const line of hunk.after) output.push(line);
        cursor = match + hunk.before.length;
      }
      for (let index = cursor; index < source.length; index++) output.push(source[index]!);
      return output.join(newline) + (trailingNewline ? newline : "");
    },
  };
}
