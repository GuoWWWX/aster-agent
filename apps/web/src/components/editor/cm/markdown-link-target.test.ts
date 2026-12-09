import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { GFM } from "@lezer/markdown";
import { livePreviewMarkdownLanguage } from "./markdown-language.js";
import { markdownLinkTarget } from "./markdown-link-target.js";

const stateFor = (doc: string) => EditorState.create({ doc, extensions: [markdown()] });

function targets(state: EditorState, nodeName = "Link"): Array<string | undefined> {
  const result: Array<string | undefined> = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== nodeName) return undefined;
      result.push(markdownLinkTarget(state, node.node));
      return false;
    },
  });
  return result;
}

describe("markdownLinkTarget", () => {
  it("undefined brackets stay literal while inline and reference links resolve", () => {
    const state = stateFor(
      "[da] [说明] [空缺][missing] [未定义][] [内联](https://example.com/inline) [空]()\n\n[显示][Site] [site][] [SITE]\n\n[site]: https://example.com/reference",
    );
    expect(targets(state)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "https://example.com/inline",
      "",
      "https://example.com/reference",
      "https://example.com/reference",
      "https://example.com/reference",
    ]);
  });

  it("image references and empty destinations resolve only when Markdown recognizes them", () => {
    const state = stateFor("![图片](photo.png) ![引用][asset] ![asset][] ![asset] ![缺失][missing] ![]()\n\n[asset]: photo.png");
    expect(targets(state, "Image")).toEqual([
      "photo.png",
      "photo.png",
      "photo.png",
      "photo.png",
      undefined,
      "",
    ]);
  });

  it("rejected destinations are literal instead of recognized links or images", () => {
    const state = stateFor("[链接](javascript:alert) ![图片](javascript:alert)");
    expect(targets(state)).toEqual([undefined]);
    expect(targets(state, "Image")).toEqual([undefined]);
  });

  it("link destinations use Markdown escaping, angle delimiters and autolink normalization", () => {
    expect(
      targets(stateFor(String.raw`[空格](<target document.md#L2>) [括号](target\(1\).md) [实体](target&amp;one.md)`)),
    ).toEqual(["target%20document.md#L2", "target(1).md", "target&one.md"]);
    expect(targets(stateFor("<https://example.com> <user@example.com>"), "Autolink")).toEqual([
      "https://example.com",
      "mailto:user@example.com",
    ]);
    expect(targets(stateFor("![图片](<figure one.png>)"), "Image")).toEqual(["figure%20one.png"]);
  });

  it("bare email URL nodes resolve to mailto without changing HTTP destinations", () => {
    const state = EditorState.create({
      doc: "联系：590731747@qq.com。备用 User.Name+tag@example.co.uk； https://example.com/user@example.com",
      extensions: [markdown({ base: livePreviewMarkdownLanguage, extensions: GFM })],
    });
    expect(targets(state, "URL")).toEqual([
      "mailto:590731747@qq.com",
      "mailto:User.Name+tag@example.co.uk",
      undefined,
    ]);
  });

  it("reference definitions follow Markdown rules and are refreshed after edits", () => {
    let state = stateFor("[动态] [代码定义]\n\n```markdown\n[代码定义]: https://example.com/code\n```");
    expect(targets(state)).toEqual([undefined, undefined]);
    state = state.update({ changes: { from: state.doc.length, insert: "\n\n[动态]: https://example.com/live" } }).state;
    expect(targets(state)).toEqual(["https://example.com/live", undefined]);
    state = state.update({
      changes: { from: state.doc.toString().lastIndexOf("\n\n[动态]:"), to: state.doc.length },
    }).state;
    expect(targets(state)).toEqual([undefined, undefined]);
  });
});
