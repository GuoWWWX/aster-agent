// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { renderAgentMarkdown } from "./agent-markdown.js";
import { patchStreamingMarkdownHost } from "./streaming-markdown-dom.js";

describe("patchStreamingMarkdownHost", () => {
  afterEach(() => {
    document.body.replaceChildren();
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
