/* eslint-disable no-restricted-imports -- migrated node:test assertions run under Vitest. */
import assert from "node:assert/strict";
import { it } from "vitest";
import { parseTableInlineMarkdown } from "./table-inline-renderer.js";

it("解析表格单元格的粗体、斜体、删除线、行内代码和链接", () => {
  assert.deepEqual(parseTableInlineMarkdown("**粗体** *斜体* ~~删除~~ `code` [链接](https://example.com)"), [
    { type: "element", tag: "strong", children: [{ type: "text", value: "粗体" }] },
    { type: "text", value: " " },
    { type: "element", tag: "em", children: [{ type: "text", value: "斜体" }] },
    { type: "text", value: " " },
    { type: "element", tag: "s", children: [{ type: "text", value: "删除" }] },
    { type: "text", value: " " },
    { type: "code", value: "code" },
    { type: "text", value: " " },
    { type: "element", tag: "a", href: "https://example.com", children: [{ type: "text", value: "链接" }] },
  ]);
});

it("解析闭合星号后紧邻正文的宽松加粗", () => {
  assert.deepEqual(parseTableInlineMarkdown("**实施单元：**集控"), [
    { type: "element", tag: "strong", children: [{ type: "text", value: "实施单元：" }] },
    { type: "text", value: "集控" },
  ]);
});

it("允许安全图片但过滤事件属性与危险链接", () => {
  const nodes = parseTableInlineMarkdown("<img src=x onerror=alert(1)> [危险](javascript:alert(1))");
  assert.deepEqual(nodes[0], { type: "image", src: "x", alt: "" });
  assert.equal(JSON.stringify(nodes).includes("onerror"), false);
  assert.equal(JSON.stringify(nodes).includes('"tag":"a"'), false);
  assert.equal(parseTableInlineMarkdown('<img src="javascript:alert(1)">').some((node) => node.type === "image"), false);
});

it("支持粗斜体嵌套、自动链接和安全图片", () => {
  const nodes = parseTableInlineMarkdown('***重点*** <https://example.com> ![图标](https://example.com/icon.png "说明")');
  assert.deepEqual(nodes, [
    {
      type: "element",
      tag: "em",
      children: [{ type: "element", tag: "strong", children: [{ type: "text", value: "重点" }] }],
    },
    { type: "text", value: " " },
    {
      type: "element",
      tag: "a",
      href: "https://example.com",
      children: [{ type: "text", value: "https://example.com" }],
    },
    { type: "text", value: " " },
    { type: "image", src: "https://example.com/icon.png", alt: "图标", title: "说明" },
  ]);
});

it("支持 Obsidian 文档引用和直接粘贴的外链", () => {
  assert.deepEqual(parseTableInlineMarkdown("[[笔记/说明.md|技术说明]] https://example.com/docs"), [
    {
      type: "element",
      tag: "a",
      href: "笔记/说明.md",
      wikilinkTarget: "笔记/说明.md",
      children: [{ type: "text", value: "技术说明" }],
    },
    { type: "text", value: " " },
    { type: "element", tag: "a", href: "https://example.com/docs", children: [{ type: "text", value: "https://example.com/docs" }] },
  ]);
});

it("无别名的 Obsidian 文档引用只显示最后的文件名", () => {
  assert.deepEqual(
    parseTableInlineMarkdown("[[../10-AI应用开发/08-项目实战/07-项目-业务Agent系统]]"),
    [{
      type: "element",
      tag: "a",
      href: "../10-AI应用开发/08-项目实战/07-项目-业务Agent系统",
      wikilinkTarget: "../10-AI应用开发/08-项目实战/07-项目-业务Agent系统",
      children: [{ type: "text", value: "07-项目-业务Agent系统" }],
    }],
  );
});

it("显式别名即使等于完整路径也保持用户写法", () => {
  assert.deepEqual(parseTableInlineMarkdown("[[笔记/说明.md|笔记/说明.md]]"), [{
    type: "element",
    tag: "a",
    href: "笔记/说明.md",
    wikilinkTarget: "笔记/说明.md",
    children: [{ type: "text", value: "笔记/说明.md" }],
  }]);
});

it("普通 Markdown 链接不会被标记为 Obsidian 文档引用", () => {
  assert.deepEqual(parseTableInlineMarkdown("[说明](笔记/说明.md)"), [
    {
      type: "element",
      tag: "a",
      href: "%E7%AC%94%E8%AE%B0/%E8%AF%B4%E6%98%8E.md",
      children: [{ type: "text", value: "说明" }],
    },
  ]);
});

it("直接粘贴的外链不会吞掉中文句末标点", () => {
  assert.deepEqual(parseTableInlineMarkdown("见 https://example.com/docs。"), [
    { type: "text", value: "见 " },
    { type: "element", tag: "a", href: "https://example.com/docs", children: [{ type: "text", value: "https://example.com/docs" }] },
    { type: "text", value: "。" },
  ]);
});

it("支持表格图片 Pandoc 宽高尺寸属性", () => {
  assert.deepEqual(parseTableInlineMarkdown("![图](diagram.png){width=180px height=90px}"), [
    { type: "image", src: "diagram.png", alt: "图", width: "180px", height: "90px" },
  ]);
});
