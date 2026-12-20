// @vitest-environment jsdom
import { it, expect } from "vitest";
import MarkdownIt from "markdown-it";
import { partHtml, renderMarkdownBlocks } from "./markdown-blocks.js";

it("chunks long paragraphs without changing link, emphasis or break boundaries", () => {
  const parser = new MarkdownIt({ breaks: true });
  const markdown = "Before\n\n" + "a **bold** [a *nested* link](https://example.com) and `code`\n".repeat(90) + "\nAfter";
  const parts = Array.from(renderMarkdownBlocks(parser, markdown, {}));
  const paragraph = parts.find(part => typeof part === "object" && part.target === "p");
  if (typeof paragraph !== "object") throw new Error("Missing progressive paragraph");
  expect(paragraph.groups.length).toBeGreaterThan(1);
  expect(parts.map(partHtml).join("")).toBe(parser.render(markdown));
  const host = document.createElement("p");
  for (const part of paragraph.groups.toReversed()) host.insertAdjacentHTML("afterbegin", part);
  expect(host.querySelectorAll("a > em")).toHaveLength(90);
  expect(host.querySelectorAll("code")).toHaveLength(90);
});
