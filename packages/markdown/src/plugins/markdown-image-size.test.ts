import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import { it } from "vitest";
import { imageLengthPixels, markdownImageSizePlugin } from "./markdown-image-size.js";

it("解析 Markdown 图片尺寸属性并将物理长度换算为像素", () => {
  const md = new MarkdownIt({ html: false }).use(markdownImageSizePlugin);
  const html = md.render('![照片](photo.png){width=2.5cm height="3.5cm"}');
  assert.ok(html.includes('width="2.5cm"'));
  assert.ok(html.includes('height="3.5cm"'));
  assert.ok(!html.includes("{width="));
  assert.ok(Math.abs((imageLengthPixels("25mm") ?? 0) - (imageLengthPixels("2.5cm") ?? 0)) < 0.001);
});

it("空格、转义、无效尺寸及行内代码保留原文", () => {
  const md = new MarkdownIt({ html: false }).use(markdownImageSizePlugin);
  for (const source of [
    "![照片](photo.png) {width=2.5cm}",
    "![照片](photo.png)\\{width=2.5cm}",
    "![照片](photo.png){width=2..5cm}",
    "![照片](photo.png){width=0cm}",
    "![照片](photo.png){width=2cm other=1}",
  ]) {
    const html = md.render(source);
    assert.ok(html.includes("width="), source);
    assert.ok(!html.includes('width="2'), source);
  }
  const codeHtml = md.render("`![照片](photo.png){width=2.5cm}`");
  assert.ok(codeHtml.includes("<code>![照片](photo.png){width=2.5cm}</code>"));
});
