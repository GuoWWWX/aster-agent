import { describe, expect, it } from "vitest";
import { StreamingSentenceSegmenter } from "./streaming-sentence-segmenter.js";

describe("StreamingSentenceSegmenter", () => {
  it("keeps the original punctuation and entire spoken address across streaming chunks", () => {
    const text = "198.51.100.27——念作：“一九八，点，五一，点，一零零，点，二七。”";
    for (const chunks of [[text], [...text]]) {
      const reader = new StreamingSentenceSegmenter();
      const spoken = [...chunks.flatMap(chunk => reader.push(chunk)), ...reader.flush()];
      expect(spoken.join("")).toBe(text);
      expect(spoken.at(-1)).toContain("一九八，点，五一，点，一零零，点，二七。”");
    }
    const reader = new StreamingSentenceSegmenter();
    const spoken = [...[..."地址一九八，点，五一，点，一零零，点，二七。"].flatMap(ch => reader.push(ch)), ...reader.flush()];
    expect(spoken.some(clause => clause.includes("一九八，点，五一，点，一零零，点，二七"))).toBe(true);
    expect(reader.push("延迟是 `＜０．５ ｍｓ`。")).toEqual(["延迟是 ＜０．５ ｍｓ。"]);
  });

  it("preserves the formatted Ping figures across streamed Markdown chunks", () => {
    const input = "这次也 Ping 通了：4 个数据包全部收到，丢包率 **0%**；平均延迟 **33 ms**（最低 33 ms，最高 34 ms）。解析到的 IP 是 `124.237.177.164`。";
    for (const chunks of [[input], [...input]]) {
      const reader = new StreamingSentenceSegmenter();
      expect([...chunks.flatMap(chunk => reader.push(chunk)), ...reader.flush()].join(""))
        .toBe(input.replace(/\*\*|`/gu, ""));
    }
    const reader = new StreamingSentenceSegmenter();
    expect(reader.push("测得 `0.5 ms`，丢包 `0%`。请查看 `src/report.ts`。").join("")).toBe("测得 0.5 ms，丢包 0%。请查看。");
  });

  it("does not break an address or a measurement at the prose length limit", () => {
    for (const figure of ["124.237.177.164", "33 ms", "一九八，点，五一，点，一零零，点，二七"]) {
      const reader = new StreamingSentenceSegmenter();
      const chunks = [..."测".repeat(70) + figure + "。"].flatMap(ch => reader.push(ch));
      expect([...chunks, ...reader.flush()].some(clause => clause.includes(figure))).toBe(true);
    }
  });

  it("hands a short completed greeting to a slow voice before more model text arrives", () => {
    const slow = new StreamingSentenceSegmenter();
    expect(slow.push("你", true)).toEqual([]);
    expect(slow.push("好，", true)).toEqual(["你好，"]);
    expect(slow.push("我们三点开会。", true)).toEqual(["我们三点开会。"]);
    expect(new StreamingSentenceSegmenter().push("你好，")).toEqual([]);
    expect(slow.push("We meet at 12:", true)).toEqual([]);
    expect(slow.push("30 with 1,000 samples.", true)).toEqual([]);
    expect(slow.flush()).toEqual(["We meet at 12:30 with 1,000 samples."]);
  });
  it("emits the first clause on early soft punctuation for fast TTFA and strips markdown noise", () => {
    const segmenter = new StreamingSentenceSegmenter();

    expect(segmenter.push("当然没问题，我先查看")).toEqual(["当然没问题，"]);
    expect(segmenter.push("[文档](https://example.com)里的 **核心配置**。")).toEqual(["我先查看文档里的 核心配置。"]);
    expect(segmenter.flush()).toEqual([]);
  });

  it("skips fenced code blocks without speaking code syntax, flushes unpunctuated tails, and clears on reset()", () => {
    const segmenter = new StreamingSentenceSegmenter();

    expect(segmenter.push("先看代码：\n```ts\nconst x = 1; console.log(x);\n```\n运行成功！")).toEqual([
      "先看代码：",
      "运行成功！",
    ]);

    expect(segmenter.push("最后补充一句没有标点的结尾")).toEqual([]);
    expect(segmenter.flush()).toEqual(["最后补充一句没有标点的结尾"]);

    segmenter.push("未说完的一段");
    segmenter.reset();
    expect(segmenter.flush()).toEqual([]);
  });

  it("skips markdown tables, horizontal rules, raw JSON, file paths, and tool or command identifiers", () => {
    const segmenter = new StreamingSentenceSegmenter();

    const streamedChunks = [
      "汇总结果如下：\n",
      "| 项目 | 状态 |\n",
      "| --- | --- |\n",
      "| `write_",
      "file` | OK |\n",
      "---\n",
      "{\n",
      '  "status": "ok"\n',
      "}\n",
      "我已经更新了 `apps/web/src/app.tsx` 并运行 `pnpm --filter @agent/web test`，",
      "接下来可以查看修改结果。",
    ];

    const spoken: string[] = [];
    for (const chunk of streamedChunks) {
      spoken.push(...segmenter.push(chunk));
    }
    spoken.push(...segmenter.flush());

    expect(spoken).toEqual([
      "汇总结果如下：",
      "我已经更新了 并运行，接下来可以查看修改结果。",
    ]);
  });

  it("strips Windows and Unix file paths from conversational sentences without splitting on colon", () => {
    const segmenter = new StreamingSentenceSegmenter();

    expect(segmenter.push("我检查了 D:\\Code\\Project\\app.ts 里的逻辑，一切正常。")).toEqual([
      "我检查了 里的逻辑，",
      "一切正常。",
    ]);
    expect(segmenter.flush()).toEqual([]);
  });

  it("starts the next clause after a number or before Chinese without breaking decimal or abbreviation tokens", () => {
    const segmenter = new StreamingSentenceSegmenter();
    expect(segmenter.push("See the U.S. report for version 2.5.然后继续。")).toEqual([
      "See the U.S. report for version 2.5.", "然后继续。",
    ]);
  });

  it("splits English sentences on period-space boundaries while preserving decimals, abbreviations, and filenames", () => {
    const segmenter = new StreamingSentenceSegmenter();

    expect(segmenter.push("Hello there.")).toEqual([]);
    expect(segmenter.push(" Check e.g. version 1.5 in app.tsx now. Next step")).toEqual([
      "Hello there.",
      "Check e.g. version 1.5 in app.tsx now.",
    ]);
    expect(segmenter.flush()).toEqual(["Next step"]);
  });
});
