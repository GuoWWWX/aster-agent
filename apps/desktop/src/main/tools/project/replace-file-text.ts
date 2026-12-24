import type { z } from "zod";
import type { replaceInFileArgumentsSchema } from "./contracts.js";
import { editProblem, matchLocations, mismatchHint } from "./edit-diagnostics.js";

type Input = z.output<typeof replaceInFileArgumentsSchema>;
type Edit = NonNullable<Input["edits"]>[number];

function locate(text: string, edit: Edit, index: number, batch: boolean) {
  const field = (name: string) => batch ? ["edits", index, name] : [name];
  const prefix = batch ? `Edit #${index + 1}: ` : "";
  let offset = 0;
  let range = text;
  if (edit.line !== undefined) {
    for (let n = 1; n < edit.line; n++) {
      offset = text.indexOf("\n", offset) + 1;
      if (!offset) throw editProblem(field("line"), `${prefix}第 ${edit.line} 行超出文件范围，请重新读取相关行。`);
    }
    const end = text.indexOf("\n", offset);
    range = text.slice(offset, end === -1 ? undefined : end).replace(/\r$/u, "");
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  let match = edit.oldText;
  if (!range.includes(match)) match = match.replace(/\r?\n/gu, newline);
  const offsets: number[] = [];
  let count = 0;
  for (let at = range.indexOf(match); at !== -1; at = range.indexOf(match, at + match.length)) {
    count++;
    if (count <= edit.expectedReplacements) offsets.push(offset + at);
  }
  if (count !== edit.expectedReplacements) {
    const scope = edit.line === undefined ? "" : `限定第 ${edit.line} 行。`;
    let hint: string;
    if (count > 0) {
      hint = matchLocations(range, match, edit.line) + "请用 line 限定目标行或增加唯一上下文，确需全部修改才填 expectedReplacements。";
    } else if (edit.line !== undefined) {
      hint = matchLocations(text, match) + "请核对原行号和该行原文。";
    } else {
      hint = mismatchHint(text, edit.oldText) || "请用 read_file 核对相关行，或改用更短的唯一原文。";
    }
    throw editProblem(field("oldText"), `${prefix}Expected ${edit.expectedReplacements} exact matches, found ${count}. ${scope}${hint}`);
  }
  // In a mixed file preserve the matched block's own line endings.
  const ending = match.match(/\r?\n/u)?.[0] ?? newline;
  const replacement = edit.newText.replace(/\r?\n/gu, ending);
  return { match, replacement, offsets };
}

export function replaceFileText(content: string, input: Input): string {
  const edits: Edit[] = input.edits ?? [{ line: input.line, oldText: input.oldText!, newText: input.newText!,
    expectedReplacements: input.expectedReplacements }];
  const batch = input.edits !== undefined;
  if (!edits.some(edit => edit.line !== undefined)) {
    // Existing batches can depend on earlier results. Use a callback to keep
    // literal JS replacement patterns ($&, $$, etc.) intact.
    return edits.reduce((text, edit, index) => {
      const { match, replacement } = locate(text, edit, index, batch);
      return text.replaceAll(match, () => replacement);
    }, content);
  }
  // Resolve all positions before changing any text, so an earlier insertion
  // cannot move a subsequent edit onto an unrelated line.
  const spans = edits.flatMap((edit, index) => {
    const { match, offsets, replacement } = locate(content, edit, index, batch);
    return offsets.map(start => ({ start, end: start + match.length, replacement, index }));
  }).sort((a, b) => a.start - b.start);
  const output: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) throw editProblem(["edits", span.index, "oldText"],
      `Edit #${span.index + 1}: 带行号的修改范围重叠，请合并后重试。`);
    output.push(content.slice(cursor, span.start), span.replacement);
    cursor = span.end;
  }
  output.push(content.slice(cursor));
  return output.join("");
}
