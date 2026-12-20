// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderAgentMarkdown } from "./agent-markdown.js";
import { patchStreamingMarkdownHost } from "./streaming-markdown-dom.js";

describe("patchStreamingMarkdownHost", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each(["jsx", "tsx", "react"])("colors incomplete %s and embedded styles as the stream grows", language => {
    const host = document.createElement("div");
    const patch = (source: string) => {
      const html = renderAgentMarkdown("~~~" + language + "\n" + source, false, false, "[]", "[]", true);
      patchStreamingMarkdownHost(host, html, { isInitial: !host.childElementCount });
      expect(host.querySelector("pre code")?.textContent?.trimEnd()).toBe(source.trimEnd());
    };
    const hasToken = (kind: string, text: string) =>
      [...host.querySelectorAll("pre code .hljs-" + kind)].some(node => node.textContent === text);
    let source = 'export default function Scene() { return (\n<main className="scene">\n';
    patch(source);
    expect(hasToken("name", "main")).toBe(true);
    expect(hasToken("attr", "className")).toBe(true);
    const first = host.querySelector(".hljs-keyword");
    const scroll = host.querySelector("pre")!;
    scroll.scrollLeft = 37;
    source += '<style jsx>{`\n.card { color: #fffdf7; margin: 12px; }\n.wheel { animation: spin 2.2s';
    patch(source);
    expect(hasToken("type", "card")).toBe(true);
    expect(hasToken("property", "animation")).toBe(true);
    expect(hasToken("literal", "#fffdf7")).toBe(true);
    expect(hasToken("number", "2.2")).toBe(true);
    source += ' infinite; width: ${size}px; }\n`}</style><svg viewBox="0 0 24 24" /></main>); }';
    patch(source);
    expect(hasToken("variable", "size")).toBe(true);
    expect(hasToken("name", "svg")).toBe(true);
    expect(hasToken("property", "width")).toBe(true);
    expect(host.querySelector(".hljs-keyword")).toBe(first);
    expect(host.querySelector("pre")).toBe(scroll);
    expect(scroll.scrollLeft).toBe(37);
  });

  it("preserves stable highlighted tokens while appending code and replacing a partial line", () => {
    const host = document.createElement("div");
    const patch = (body: string) => {
      const html = renderAgentMarkdown("~~~ts\n" + body, false, false, "[]", "[]", true);
      patchStreamingMarkdownHost(host, html, { isInitial: !host.childElementCount });
      const reference = document.createElement("div");
      reference.innerHTML = html;
      expect(host.querySelector("code")!.innerHTML).toBe(reference.querySelector("code")!.innerHTML);
    };
    patch("const x = 1;\n");
    const token = host.querySelector("code > span");
    expect(token).not.toBeNull();
    patch("const x = 1;\nconst y = 'partial");
    patch("const x = 1;\nconst y = 'partial <tag>';\n");
    expect(host.querySelector("code > span")).toBe(token);
    patch("return 42;");
  });

  it("keeps the table scroller and stable rows while editing the last row, appending or resetting", () => {
    const host = document.createElement("div");
    const patch = (title: string, rows: string[]) => {
      const content = ["Intro", "", "| " + title + " | Value |", "|---|---|", ...rows].join("\n");
      patchStreamingMarkdownHost(host, renderAgentMarkdown(content, false, false, "[]", "[]", true),
        { isInitial: !host.childElementCount });
    };
    const first = "| First | **stable** |";
    patch("Label", [first, "| Next | par"]);
    const scroller = host.querySelector<HTMLElement>(".agent-markdown__table-scroll")!;
    const row = host.querySelector("tbody tr");
    scroller.scrollLeft = 95;
    patch("Label", [first, "| Next | partial |", "| Last | 3 |"]);
    expect(host.querySelector(".agent-markdown__table-scroll")).toBe(scroller);
    expect(scroller.scrollLeft).toBe(95);
    expect(host.querySelector("tbody tr")).toBe(row);
    expect(host.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(host.textContent).toContain("partial");
    patch("Label", [first]);
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(host.querySelector("tbody tr")).toBe(row);
    patch("Updated", ["| Other | 42 |"]);
    expect(host.querySelector("th")?.textContent).toBe("Updated");
    expect(host.textContent).not.toContain("stable");
  });

  it("marks initial streaming blocks with data-stream-initial and appends smooth chunks without replacing the paragraph", () => {
    const host = document.createElement("div");
    document.body.append(host);

    patchStreamingMarkdownHost(host, renderAgentMarkdown("你好", false, false, "[]", "[]", true), {
      isInitial: true,
    });
    const paragraph = host.querySelector("p");
    expect(paragraph).not.toBeNull();
    expect(paragraph?.getAttribute("data-stream-initial")).toBe("true");
    expect(paragraph?.getAttribute("data-stream-enter")).toBeNull();

    patchStreamingMarkdownHost(host, renderAgentMarkdown("你好世界", false, false, "[]", "[]", true), {
      isInitial: false,
    });
    expect(host.querySelector("p")).toBe(paragraph);
    expect(paragraph?.textContent).toBe("你好世界");
    const chunks = paragraph?.querySelectorAll(".agent-markdown__stream-chunk");
    expect(chunks).toHaveLength(1);
    expect(chunks?.[0]?.textContent).toBe("世界");

    let text = "你好世界";
    for (let index = 1; index <= 14; index += 1) {
      text += `-${index}`;
      patchStreamingMarkdownHost(host, renderAgentMarkdown(text, false, false, "[]", "[]", true), {
        isInitial: false,
      });
    }
    expect(paragraph?.textContent).toBe(text);
    expect(paragraph?.querySelectorAll(".agent-markdown__stream-chunk").length).toBeLessThanOrEqual(12);
  });

  it("keeps completed inline nodes intact while continuing to append trailing stream chunks", () => {
    const host = document.createElement("div");
    document.body.append(host);

    patchStreamingMarkdownHost(
      host,
      renderAgentMarkdown("参考 **核心模块** 与 `util`：", false, false, "[]", "[]", true),
      { isInitial: true },
    );
    const paragraph = host.querySelector("p");
    const strong = paragraph?.querySelector("strong");
    const inlineCode = paragraph?.querySelector("code");

    patchStreamingMarkdownHost(
      host,
      renderAgentMarkdown("参考 **核心模块** 与 `util`：已处理完成", false, false, "[]", "[]", true),
      { isInitial: false },
    );
    expect(host.querySelector("p")).toBe(paragraph);
    expect(paragraph?.querySelector("strong")).toBe(strong);
    expect(paragraph?.querySelector("code")).toBe(inlineCode);
    expect(paragraph?.querySelector(".agent-markdown__stream-chunk")?.textContent).toBe("已处理完成");
  });

  it("preserves completed blocks, list items, and code <pre> containers while animating only newly added items", () => {
    const host = document.createElement("div");
    document.body.append(host);

    const firstStep = "# 标题\n\n- 第一项";
    patchStreamingMarkdownHost(host, renderAgentMarkdown(firstStep, false, false, "[]", "[]", true), {
      isInitial: true,
    });
    const heading = host.querySelector("h1");
    const list = host.querySelector("ul");
    const firstListItem = list?.querySelector("li");

    const secondStep = `${firstStep}\n- 第二项\n\n\`\`\`ts\nconst a = 1;`;
    patchStreamingMarkdownHost(host, renderAgentMarkdown(secondStep, false, false, "[]", "[]", true), {
      isInitial: false,
    });
    expect(host.querySelector("h1")).toBe(heading);
    expect(host.querySelector("ul")).toBe(list);
    expect(list?.querySelectorAll("li")[0]).toBe(firstListItem);
    expect(list?.querySelectorAll("li")[1]?.getAttribute("data-stream-enter")).toBe("true");
    const codeCard = host.querySelector(".agent-markdown__code-block");
    const pre = codeCard?.querySelector("pre");
    expect(codeCard?.getAttribute("data-stream-enter")).toBe("true");

    const thirdStep = `${secondStep}\nconst b = 2;`;
    patchStreamingMarkdownHost(host, renderAgentMarkdown(thirdStep, false, false, "[]", "[]", true), {
      isInitial: false,
    });
    expect(host.querySelector(".agent-markdown__code-block")).toBe(codeCard);
    expect(codeCard?.querySelector("pre")).toBe(pre);
    expect(pre?.textContent).toContain("const b = 2;");
  });
});

it("parses only the new tail of a long reply and revisits rewritten earlier blocks", () => {
  const host = document.createElement("div");
  const prefix = Array.from({ length: 100 }, (_, index) => `<p>line ${index}</p>\n`).join("");
  const write = vi.spyOn(Element.prototype, "innerHTML", "set");
  try {
    patchStreamingMarkdownHost(host, prefix + "<p>start</p>", { isInitial: true });
    const first = host.firstChild;
    write.mockClear();
    patchStreamingMarkdownHost(host, prefix + "<p>start and end</p>", { isInitial: false });
    expect(write.mock.calls[0]?.[0]).toBe("<p>start and end</p>");
    expect(host.firstChild).toBe(first);
    expect(host.lastElementChild?.textContent).toBe("start and end");
    patchStreamingMarkdownHost(host, "<p>line 0</p>\n<h2>heading</h2>", { isInitial: false });
    expect(host.children).toHaveLength(2);
    expect(host.lastElementChild?.tagName).toBe("H2");
  } finally { write.mockRestore(); }
});

it("stages a burst without breaking graphemes or queuing more renders", () => {
  const host = document.createElement("div");
  patchStreamingMarkdownHost(host, "<p>开头</p>", { isInitial: true });
  const burst = "👩🏽‍💻👨‍👩‍👧‍👧继续输入一些中文字符";
  patchStreamingMarkdownHost(host, "<p>开头" + burst + "</p>", { isInitial: false });
  const chunks = [...host.querySelectorAll<HTMLElement>(".agent-markdown__stream-chunk")];
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.length).toBeLessThanOrEqual(3);
  expect(chunks.map(chunk => chunk.textContent).join("")).toBe(burst);
  expect(chunks.at(-1)?.style.animationDelay).toBe("32ms");
  expect(chunks.some(chunk => chunk.textContent?.includes("👨‍👩‍👧‍👧"))).toBe(true);
  for (let i = 1; i <= 30; i++) {
    patchStreamingMarkdownHost(host, "<p>开头" + burst.repeat(i + 1) + "</p>", { isInitial: false });
    expect(host.querySelectorAll("span").length).toBeLessThanOrEqual(12);
    expect(host.textContent).toBe("开头" + burst.repeat(i + 1));
  }
});

it("does not animate an existing sentence again when Markdown closes", () => {
  const host = document.createElement("div");
  patchStreamingMarkdownHost(host, "<p>这是**原来的内容</p>", { isInitial: true });
  patchStreamingMarkdownHost(host, "<p>这是<strong>原来的内容</strong></p>", { isInitial: false });
  expect(host.querySelector("strong")?.hasAttribute("data-stream-inline-enter")).toBe(false);
  patchStreamingMarkdownHost(host, "<p>这是<strong>原来的内容</strong>，继续输出。</p>", { isInitial: false });
  expect(host.textContent).toBe("这是原来的内容，继续输出。");
});
