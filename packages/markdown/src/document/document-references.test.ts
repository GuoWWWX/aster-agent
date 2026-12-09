import assert from "node:assert/strict";
import { it } from "vitest";
import {
  createDocumentReference,
  formatReferenceLineBadge,
  referenceLineLabel,
  referencePathCandidates,
  resolveDocumentReference,
  stripReferenceMetadata,
} from "./document-references.js";

it("章节引用选择整个章节及子章节，遇到同级标题结束", () => {
  const source = "# 开头\n正文\n## 部署\n内容\n### 子章节\n子内容\n## 下节\n其他";
  const range = resolveDocumentReference(source, "file.md#部署")!;
  assert.equal(source.slice(range.from, range.to), "## 部署\n内容\n### 子章节\n子内容");
  assert.equal(referenceLineLabel(range), "第 3–6 行");
  assert.equal(formatReferenceLineBadge(range), "#L3-6");
  assert.equal(resolveDocumentReference("# 重复\n甲\n# 重复\n乙", "#重复-1")?.startLine, 3);
});

it("显式行范围支持 CRLF、UTF-16 与行尾略微超界容错", () => {
  const source = "第一行\r\n👌 第二行\r\n第三行";
  const range = resolveDocumentReference(source, "#L2-L3")!;
  assert.equal(source.slice(range.from, range.to), "👌 第二行\r\n第三行");
  assert.equal(resolveDocumentReference(source, "#L2-L9")?.endLine, 3);
  for (const target of ["#L0", "#L3-L2", "#L99"]) {
    assert.equal(resolveDocumentReference(source, target), undefined);
  }
});

it("段落 ID 定位多行段落、独立 ID 和列表条目，拒绝重复和代码示例", () => {
  const source = "开头\n\n第一行\n第二行 ^rule\n\n末尾";
  const range = resolveDocumentReference(source, "#^rule")!;
  assert.equal(source.slice(range.from, range.to), "第一行\n第二行");
  assert.equal(resolveDocumentReference("正文\n\n^one", "#^one")?.startLine, 1);
  assert.equal(resolveDocumentReference("- 第一项\n- 第二项 ^two", "#^two")?.startLine, 2);
  assert.equal(resolveDocumentReference("甲 ^id\n\n乙 ^id", "#^id"), undefined);
  assert.equal(resolveDocumentReference("```\n示例 ^id\n```", "#^id"), undefined);
  assert.equal(resolveDocumentReference("^id", "#^id"), undefined);
  const quoted = "> 前段\n>\n> 目标第一行\n> 第二行 ^quote";
  const quotedRange = resolveDocumentReference(quoted, "#^quote")!;
  assert.equal(quoted.slice(quotedRange.from, quotedRange.to), "> 目标第一行\n> 第二行");
});

it("复制行范围后插入前置内容，稳定引用更新到当前行号", () => {
  const source = "开头\n第一行\n第二行\n末尾";
  const result = createDocumentReference(source, 3, source.indexOf("末尾"), "lines", "notes/file.md", "range-id");
  let anchored = source;
  for (const change of [...result.changes].reverse()) {
    anchored = anchored.slice(0, change.from) + change.insert + anchored.slice(change.to);
  }
  assert.equal(stripReferenceMetadata(anchored), source);
  const target = result.reference.slice(2).split("|", 1)[0]!;
  const range = resolveDocumentReference("新增\n" + anchored, target)!;
  assert.equal(referenceLineLabel(range), "第 3–4 行");
  assert.equal(stripReferenceMetadata(("新增\n" + anchored).slice(range.from, range.to)), "第一行\n第二行");
});

it("元数据隐藏保留代码示例，路径候选支持工作区根路径、代码后缀与越界过滤", () => {
  const code = "```md\n正文 ^id\n<!--md-king:range id:start-->\n```";
  assert.equal(stripReferenceMetadata(code), code);
  assert.equal(stripReferenceMetadata("**正文** ^id\n<!--md-king:range id:end-->"), "**正文**\n");

  assert.deepEqual(referencePathCandidates("/docs/说明.md#L2", "notes/a.md"), ["docs/说明.md"]);
  assert.equal(referencePathCandidates("../%E8%AF%B4%E6%98%8E.md", "notes/a.md")[0], "说明.md");
  assert.deepEqual(referencePathCandidates("src/app.tsx#L1-10", undefined, { allowAnyExtension: true }), ["src/app.tsx"]);
  assert.deepEqual(referencePathCandidates("src/app.tsx#L1-10", "notes/a.md"), []);
  assert.deepEqual(referencePathCandidates("../../escape.md", "notes/a.md"), []);
  assert.deepEqual(referencePathCandidates("https://example.com", "a.md"), []);
});
