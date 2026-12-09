import { describe, expect, it } from "vitest";
import { mermaidMarkdownLayout, prepareMermaidMarkdown } from "./mermaid-markdown.js";

describe("mermaid-markdown", () => {
  it("单个编号步骤保留原文，不能当成有序列表增加缩进", () => {
    for (const label of [
      "3. 内存空间零值初始化\\n(默认清零，保证成员变量不赋初值即可用)",
      "4. 设置对象头 (Object Header)",
      "5. **执行构造方法**\\n(程序员编写的字段赋值与构造函数逻辑)",
    ]) {
      const source = `flowchart TD\nA["${label}"]`;
      const result = prepareMermaidMarkdown(source);
      expect(result.source).not.toContain("<ol");
      expect(result.source).not.toContain("<li>");
      expect(result.source).toContain(label.slice(0, 3));
      if (label.includes("**")) expect(result.source).toContain("<strong>执行构造方法</strong>");
      else expect(result.source).toBe(source);
    }
  });

  it("流程图标签支持 Markdown 格式、列表和公式", () => {
    const source = 'flowchart LR\nsubgraph g["**标题**"]\nA["**粗体** *斜体* `代码` $x^2$<br/>- 第一项<br/>- 第二项"] -->|"**连线** `id`"| B["1. 第一项<br/>2. 第二项"]\nend';
    const result = prepareMermaidMarkdown(source);
    expect(result.hasRichLabels).toBe(true);
    for (const expected of [
      "<strong>标题</strong>",
      "<strong>粗体</strong>",
      "<em>斜体</em>",
      "<code>代码</code>",
      "$$x^2$$",
      "<ul>",
      "<ol>",
      "<strong>连线</strong>",
    ]) {
      expect(result.source).toContain(expected);
    }
  });

  it("兼容 Mermaid 原生 Markdown 字符串和内部代码反引号", () => {
    const result = prepareMermaidMarkdown('flowchart LR\nA["`**标题** 与 `x`<br/>- 内容`"] --> B["正常"]');
    expect(result.hasRichLabels).toBe(true);
    expect(result.source).toMatch(/<strong>标题<\/strong>/);
    expect(result.source).toMatch(/<code>x<\/code>/);
    expect(result.source).toMatch(/<ul>/);
  });

  it("反斜杠换行的列表在布局前识别，并保留代码中的字面换行符", () => {
    const tick = String.fromCharCode(96);
    const source = `flowchart TD\nA -->|"说明\\n1. 示例 ${tick}\\n${tick}\\n2. 继续"| B`;
    const result = prepareMermaidMarkdown(source);
    expect(result.hasRichLabels).toBe(true);
    expect(result.source).toMatch(/<ol>/);
    expect(result.source).toContain("<code>\\n</code>");
    expect(result.source).toMatch(/<li>继续<\/li>/);
  });

  it("反斜杠换行不能破坏公式中的 LaTeX 命令", () => {
    const source = 'flowchart TD\nA -->|"公式 $\\nu$\\n1. 计算 $x^2$\\n2. 完成"| B';
    const result = prepareMermaidMarkdown(source);
    expect(result.hasRichLabels).toBe(true);
    expect(result.source).toContain("$$\\nu$$");
    expect(result.source).toContain("$$x^2$$");
    expect(result.source).toMatch(/<ol>/);
  });

  it("普通标签和转义后的字面反斜杠保持原意", () => {
    const ordinary = 'flowchart TD\nA["普通\\n换行"]';
    expect(prepareMermaidMarkdown(ordinary)).toEqual({ source: ordinary, hasRichLabels: false });
    const escaped = 'flowchart TD\nA["**加粗** 字面 \\\\n"]';
    const result = prepareMermaidMarkdown(escaped);
    expect(result.source).toContain("字面 \\n");
    expect(result.source).not.toContain("<br>");
  });

  it("普通标签、注释、样式和链接配置保持原样", () => {
    const source = 'flowchart LR\n%% A["**注释**"]\nA["普通 3 * 4"] --> B["金额 $5"]\nclick A "https://example.com/**"\nclassDef a fill:#123';
    expect(prepareMermaidMarkdown(source)).toEqual({ source, hasRichLabels: false });
  });

  it("注释中的未闭合引号不会吞掉后面的标签", () => {
    const source = 'flowchart LR\n%% 未闭合 " 注释\nA["**节点**"]';
    const result = prepareMermaidMarkdown(source);
    expect(result.source).toContain('%% 未闭合 " 注释');
    expect(result.source).toContain("<strong>节点</strong>");
  });

  it("保留 frontmatter、跨行配置和行尾注释的原文", () => {
    const source = '---\nconfig:\n  label: "**配置原文**"\n---\n%%{init: {\n "label": "**指令原文**"\n}}%%\nflowchart LR\nA["普通"] %% "未闭合注释\nB["**节点**"]';
    const result = prepareMermaidMarkdown(source);
    expect(result.source).toContain('label: "**配置原文**"');
    expect(result.source).toContain('"label": "**指令原文**"');
    expect(result.source).toContain('%% "未闭合注释');
    expect(result.source).toContain("<strong>节点</strong>");
  });

  it("用户明确关闭 HTML 标签时保留 Mermaid 原有行为", () => {
    for (const source of [
      '---\nconfig:\n  htmlLabels: false\n---\nflowchart LR\nA["**节点**"]',
      '%%{init: {"flowchart": {"htmlLabels": false}}}%%\nflowchart LR\nA["**节点**"]',
    ]) {
      expect(prepareMermaidMarkdown(source)).toEqual({ source, hasRichLabels: false });
    }
  });

  it("代码中的美元符号保持原样，已有 Mermaid 公式不被改写", () => {
    const source = 'flowchart LR\nA["`$x$` 与 $$y^2$$"]';
    const result = prepareMermaidMarkdown(source);
    expect(result.source).toContain("<code>$x$</code>");
    expect(result.source).toContain("$$y^2$$");
  });

  it("状态图、类图、实体关系图等的引号标签支持格式", () => {
    for (const source of [
      'stateDiagram-v2\nstate "**状态** `id` $x^2$" as A',
      'classDiagram\nclass A["**状态** `id` $x^2$"]',
      'erDiagram\nA ||--o{ B : "**状态** `id` $x^2$"',
      'requirementDiagram\nrequirement doc {\ntext: "**状态** `id` $x^2$"\n}',
      'block-beta\nA["**状态** `id` $x^2$"]',
      'kanban\nboard["**状态** `id` $x^2$"]',
    ]) {
      const result = prepareMermaidMarkdown(source);
      expect(result.hasRichLabels).toBe(true);
      expect(result.source).toContain("<strong>状态</strong>");
      expect(result.source).toContain("<code>id</code>");
      expect(result.source).toContain("$$x^2$$");
    }
  });

  it("架构图保留行内代码和多行列表直到 SVG 标签完成排版", () => {
    const source = 'architecture-beta\nservice api(server)["**服务** `id` $x^2$<br/>- 第一项<br/>- 第二项"]';
    const result = prepareMermaidMarkdown(source);
    expect(result.hasRichLabels).toBe(true);
    expect(Object.values(result.replacements ?? {})).toEqual(["**服务** `id` $x^2$<br/>- 第一项<br/>- 第二项"]);
    expect(result.source).toMatch(/\["MKMD\d+X"\]/);
  });

  it("没有适配的图表类型保持原样", () => {
    const source = "sequenceDiagram\nA->>B: **消息** $x^2$";
    expect(prepareMermaidMarkdown(source)).toEqual({ source, hasRichLabels: false });
  });

  it("时序图长注释在布局前换行，保留原文和已有换行", () => {
    const content = "使用浏览器完成授权，安全返回会话结果".repeat(4);
    const source = `sequenceDiagram\nA->>B: 普通消息\nNote over A,B: 短说明<br/>${content}`;
    const result = prepareMermaidMarkdown(source);
    expect(result.source).toContain("Note over A,B: 短说明<br/>");
    expect(result.source.split("<br/>").length).toBeGreaterThan(2);
    expect(result.source.split("<br/>").join("")).toBe(source.split("<br/>").join(""));
    expect(result.hasRichLabels).toBe(false);
  });

  it("跨参与者的注释使用实测色带宽度，单参与者注释保持紧凑", () => {
    const content = "下一次该线程或其他线程再访问时，指针已经是健康的，直接零开销直达！";
    const source = `sequenceDiagram\nNote over A: ${content}\nNote over A,D: ${content}`;
    const compact = prepareMermaidMarkdown(source).source.split("\n");
    const fitted = prepareMermaidMarkdown(source, [1100, 1100]).source.split("\n");
    expect(fitted[1]).toBe(compact[1]);
    expect(compact[2]).toContain("<br/>");
    expect(fitted[2]).toBe(`Note over A,D: ${content}`);
  });

  it("时序图注释换行保留组合格式、代码、公式和显式换行配置", () => {
    const content = "授权完成并安全返回结果".repeat(5);
    const source = `sequenceDiagram\nNote over A,B: **${content}** \`token\` $x^2$\nNote over A: nowrap: ${content}`;
    const result = prepareMermaidMarkdown(source);
    const [, bold, nowrap] = result.source.split("\n");
    expect(bold).toMatch(/\*\*<br\/>\*\*/);
    expect(bold).toContain("`token`");
    expect(bold).toContain("$x^2$");
    expect(nowrap).toBe(`Note over A: nowrap: ${content}`);
  });

  it("固定高度图表为单独使用列表的标签预留空间", () => {
    expect(mermaidMarkdownLayout("gantt\n任务<br/>- 第一项<br/>- 第二项 :a, 2026-01-01, 1d").ganttBarHeight ?? 0).toBeGreaterThan(20);
    expect(mermaidMarkdownLayout('packet-beta\n0-7: "标题<br/>1. 第一项<br/>2. 第二项"').packetRowHeight ?? 0).toBeGreaterThan(32);
    expect(mermaidMarkdownLayout("journey\n标题<br/>- 第一项<br/>- 第二项: 5: 用户").journeyTaskHeight ?? 0).toBeGreaterThan(50);
  });
});
