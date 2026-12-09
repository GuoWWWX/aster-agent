// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_CATALOG, DEFAULT_MODEL_REASONING_RULES } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { ModelReasoningCatalogSettings } from "./model-reasoning-catalog-settings.js";
import { createReasoningCatalogDraft, reasoningCatalogModels } from "./model-reasoning-catalog-draft.js";

let root: Root | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} unobserve(): void {} });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});
afterEach(() => {
  clearMessages();
  act(() => root?.unmount()); root = null; document.body.replaceChildren();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

async function render(client: MockAgentClient): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container); root = createRoot(container);
  await act(async () => { root?.render(<TooltipProvider><MessageViewport /><ModelReasoningCatalogSettings agentClient={client} /></TooltipProvider>); await Promise.resolve(); });
  return container;
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(candidate => candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}
function click(label: string): void { act(() => button(label).click()); }
function input(label: string, value: string): void {
  const node = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`);
  expect(node, label).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")?.set?.call(node, value);
    node?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save(): Promise<void> {
  await act(async () => { button("保存修改").click(); await Promise.resolve(); });
}
async function selectProtocol(label: string, trigger = "推理配置对话协议"): Promise<void> {
  await act(async () => { button(trigger).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); await Promise.resolve(); });
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent === label);
  expect(option, label).toBeDefined();
  act(() => option?.click());
}

it("keeps protocol options independent, saves a change, and reloads it", async () => {
  const client = new MockAgentClient();
  const container = await render(client);
  expect(container.querySelector("h2")?.textContent).toBe("模型目录");
  const initialSaveButton = button("已保存");
  expect(initialSaveButton.disabled).toBe(true);
  expect(initialSaveButton.getAttribute("data-dirty")).toBe("false");
  act(() => container.querySelector<HTMLInputElement>('[aria-label="启用 低 | low"]')?.click());
  expect(button("保存修改").getAttribute("data-dirty")).toBe("true");
  expect(button("保存修改").disabled).toBe(false);
  await selectProtocol("OpenAI Responses");
  expect(container.querySelector<HTMLInputElement>('[aria-label="启用 低 | low"]')?.checked).toBe(true);
  await selectProtocol("OpenAI Chat Completions");
  expect(container.querySelector<HTMLInputElement>('[aria-label="启用 低 | low"]')?.checked).toBe(false);
  await selectProtocol("通配符", "模型匹配方式");
  input("模型匹配规则", "gpt-6-*, gpt-6.1-*");
  await save();
  const saved = await client.getModelCatalog();
  expect(saved.reasoningRules?.find(rule => rule.modelKey === "gpt6" && rule.apiFormat === "openai-chat-completions")?.options[0]?.enabled).toBe(false);
  expect(saved.reasoningRules?.find(rule => rule.modelKey === "gpt6" && rule.apiFormat === "openai-responses")?.options[0]?.enabled).toBe(true);
  act(() => root?.unmount()); root = null; document.body.replaceChildren();
  const reloaded = await render(client);
  expect(reloaded.querySelector<HTMLInputElement>('[aria-label="启用 低 | low"]')?.checked).toBe(false);
});

it("adds and edits a provider in a dialog and restricts the model protocol menu", async () => {
  const client = new MockAgentClient();
  await render(client);
  click("添加推理供应商");
  click("确定");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("请填写供应商名称");
  input("供应商名称", "My gateway");
  const response = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')][1]!;
  act(() => response.click());
  click("确定");
  click("编辑供应商 My gateway");
  input("供应商名称", "Gateway renamed");
  input("供应商官方文档地址", "https://example.test/reasoning");
  click("供应商图标：自动首字母");
  const logo = document.querySelector<HTMLButtonElement>('[role="option"][title="DeepSeek"]');
  expect(logo).not.toBeNull(); act(() => logo?.click());
  click("确定");
  click("为 Gateway renamed 添加模型");
  input("推理模型名称", "Custom model");
  input("模型匹配规则", "private-model-*");
  expect(document.querySelector<HTMLAnchorElement>('a[href="https://example.test/reasoning"]')).not.toBeNull();
  await selectProtocol("OpenAI Responses");
  click("添加");
  input("新增推理强度显示名称", "深入"); input("新增推理强度接口参数", "deep"); click("完成新增推理强度");
  await selectProtocol("OpenAI Chat Completions");
  expect(document.body.textContent).toContain("尚未配置推理强度");
  await selectProtocol("OpenAI Responses");
  expect(document.body.textContent).toContain("深入");
  click("编辑供应商 Gateway renamed");
  const checked = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')][1]!;
  act(() => checked.click()); click("确定");
  expect(button("推理配置对话协议").textContent).toContain("OpenAI Chat Completions");
  await act(async () => { button("推理配置对话协议").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); await Promise.resolve(); });
  expect([...document.querySelectorAll('[role="option"]')].map(node => node.textContent)).toEqual(["OpenAI Chat Completions"]);
  act(() => document.querySelector<HTMLElement>('[role="option"]')?.click());
  await save();
  const saved = await client.getModelCatalog();
  const provider = saved.reasoningProviders?.find(item => item.name === "Gateway renamed");
  expect(provider).toMatchObject({ icon: "deepseek", sourceUrl: "https://example.test/reasoning", apiFormats: ["openai-chat-completions"] });
  expect(saved.reasoningRules?.find(item => item.providerId === provider?.id && item.apiFormat === "openai-responses")?.options).toEqual([{ kind: "custom_effort", value: "deep", displayName: "深入", enabled: true }]);
  click("编辑供应商 Gateway renamed");
  act(() => document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')[1]?.click()); click("确定");
  await selectProtocol("OpenAI Responses");
  expect(document.body.textContent).toContain("深入");
});

it("confirms provider deletion and keeps an explicitly empty catalog empty after reload", async () => {
  const client = new MockAgentClient();
  await client.saveModelCatalog({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [DEFAULT_MODEL_CATALOG.reasoningProviders![0]!],
    reasoningRules: DEFAULT_MODEL_REASONING_RULES.filter(rule => rule.providerId === "openai") });
  await render(client);
  click("删除供应商 OpenAI"); click("取消"); expect(document.body.textContent).toContain("GPT-6.1 Sol");
  click("删除供应商 OpenAI"); click("确认删除"); await save();
  expect(await client.getModelCatalog()).toMatchObject({ reasoningProviders: [], reasoningRules: [] });
  act(() => root?.unmount()); root = null; document.body.replaceChildren();
  expect((await render(client)).textContent).toContain("暂无供应商");
});

it("uploads and persists a local logo, rejects unsupported files, and can return to a built-in logo", async () => {
  const client = new MockAgentClient();
  await render(client);
  click("编辑供应商 OpenAI");
  const picker = document.querySelector<HTMLInputElement>('[aria-label="供应商 Logo 文件"]')!;
  const chooseFile = vi.spyOn(picker, "click");
  click("上传供应商 Logo"); expect(chooseFile).toHaveBeenCalledOnce();
  expect([...document.querySelectorAll("button")].some(item => item.textContent?.trim() === "上传图片")).toBe(false);
  Object.defineProperty(picker, "files", { configurable: true, value: [new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" })] });
  act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("PNG、JPEG");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
  vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader) {
    Object.defineProperty(this, "result", { value: png }); this.dispatchEvent(new Event("load"));
  });
  Object.defineProperty(picker, "files", { configurable: true, value: [new File(["image"], "logo.png", { type: "image/png" })] });
  act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(document.querySelector<HTMLImageElement>('[role="dialog"] img')?.src).toBe(png);
  click("确定"); await save();
  expect((await client.getModelCatalog()).reasoningProviders?.find(item => item.id === "openai")?.imageDataUrl).toBe(png);
  click("编辑供应商 OpenAI"); click("供应商图标：OpenAI");
  act(() => document.querySelector<HTMLButtonElement>('[role="option"][title="Google Gemini"]')?.click());
  click("确定"); await save();
  const provider = (await client.getModelCatalog()).reasoningProviders?.find(item => item.id === "openai");
  expect(provider?.imageDataUrl).toBeUndefined(); expect(provider?.icon).toBe("google");
});

it("preserves the draft and exposes retry when saving fails", async () => {
  const client = new MockAgentClient();
  vi.spyOn(client, "saveModelCatalog").mockRejectedValue(new Error("write failed"));
  const container = await render(client);
  click("为 OpenAI 添加模型"); await save();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("保存失败");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain("新模型"); expect(button("保存修改").disabled).toBe(false);
});

it("validates regex patterns without splitting quantifier commas and persists exact mode separately", async () => {
  const client = new MockAgentClient();
  await render(client);
  await selectProtocol("正则表达式", "模型匹配方式");
  input("模型匹配规则", "^(gpt|model)-[0-9]{1,3}$");
  await save();
  const rule = (await client.getModelCatalog()).reasoningRules?.find(item => item.modelKey === "gpt6");
  expect(rule).toMatchObject({ matchMode: "regex", matches: ["^(gpt|model)-[0-9]{1,3}$"] });
  input("模型匹配规则", "["); await save();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("正则表达式必须有效");
  await selectProtocol("指定具体模型", "模型匹配方式"); input("模型匹配规则", "my-model"); await save();
  expect((await client.getModelCatalog()).reasoningRules?.find(item => item.modelKey === "gpt6")).toMatchObject({ matchMode: "exact", matches: ["my-model"] });
});

it("retains older flat custom rules while preparing the supplier tree", () => {
  const catalog = createReasoningCatalogDraft({ defaultContextWindow: 12345, models: [], version: 1,
    reasoningRules: [{ id: "old-custom", name: "Old model", matches: ["old-*"], apiFormat: "openai-responses", options: [] }] });
  expect(catalog.reasoningProviders.some(provider => provider.id === "custom")).toBe(true);
  expect(catalog.reasoningRules[0]).toMatchObject({ id: "old-custom", providerId: "custom", modelKey: "old-custom", matches: ["old-*"] });
  expect(catalog.defaultContextWindow).toBe(12345);
});

it("adds missing built-in models without replacing existing overrides", async () => {
  const client = new MockAgentClient();
  const override = { ...DEFAULT_MODEL_REASONING_RULES[0]!, options: [] };
  await client.saveModelCatalog({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [{ ...DEFAULT_MODEL_CATALOG.reasoningProviders![0]!, name: "My OpenAI" }], reasoningRules: [override] });
  await render(client); click("补齐内置模型"); await save();
  const saved = await client.getModelCatalog();
  expect(saved.reasoningRules).toHaveLength(DEFAULT_MODEL_REASONING_RULES.length);
  expect(saved.reasoningRules?.find(item => item.id === override.id)?.options).toEqual([]);
  expect(saved.reasoningRules?.some(item => item.modelKey === "claude-latest")).toBe(true);
  expect(saved.reasoningProviders?.some(item => item.id === "meta")).toBe(true);
  expect(saved.reasoningProviders?.find(item => item.id === "openai")?.name).toBe("My OpenAI");
});

it("orders groups by numeric version without changing stored matching precedence", () => {
  const source = DEFAULT_MODEL_REASONING_RULES[0]!;
  const rules = ["Model 2.9", "Model 10", "Model 2.10"].map((name, index) => ({ ...source, id: String(index), modelKey: String(index), name }));
  expect(reasoningCatalogModels(rules).map(model => model.name)).toEqual(["Model 10", "Model 2.10", "Model 2.9"]);
  expect(rules.map(rule => rule.name)).toEqual(["Model 2.9", "Model 10", "Model 2.10"]);
});

it("finds concrete Fable versions inside a wildcard group without displaying audit metadata", async () => {
  await render(new MockAgentClient());
  for (const query of ["claude-fable-5-1", "Claude Fable 5.1", "Claudefable 5"]) {
    input("搜索供应商或模型", query);
    expect(document.body.textContent).not.toContain("未找到匹配的供应商或模型");
  }
  const row = document.querySelector<HTMLButtonElement>('li button[title*="Claude 5"]');
  expect(row).not.toBeNull(); act(() => row?.click());
  expect(document.querySelector('[aria-label="已核对型号"]')).toBeNull();
  expect(document.body.textContent).not.toContain("官方目录");
  expect(document.body.textContent).not.toContain("2026-10-15");
  input("模型匹配规则", "claude-opus-5*");
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="模型匹配规则"]')?.value).toBe("claude-opus-5*");
});

it("starts completely collapsed with bare hover action icons, renders category tags, and keeps Basic Config compact", async () => {
  const client = new MockAgentClient();
  const container = await render(client);
  const aside = container.querySelector("aside")!;
  const providerButtons = [...aside.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];
  expect(providerButtons.length).toBeGreaterThan(0);
  expect(providerButtons.every(btn => btn.getAttribute("aria-expanded") === "false")).toBe(true);
  expect(aside.querySelectorAll("li button[aria-pressed]").length).toBe(0);
  expect(aside.innerHTML).not.toContain("bg-[var(--app-panel)]");

  const basicConfigCard = container.querySelector('[aria-label="推理模型基本配置"]')!;
  expect(basicConfigCard.querySelector('[role="radiogroup"]')).toBeNull();
  expect(container.textContent).not.toContain("每行一个匹配模式");
  const matchTextarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="模型匹配规则"]')!;
  expect(matchTextarea.className).toContain("resize-none");
  expect(Number(matchTextarea.getAttribute("rows"))).toBeGreaterThanOrEqual(4);

  click("展开 OpenAI");
  expect(button("收起 OpenAI").getAttribute("aria-expanded")).toBe("true");
  expect(button("展开 OpenAI 生图").getAttribute("aria-expanded")).toBe("false");
  expect(button("展开 OpenAI 生图").querySelector(".model-tag-pill")).not.toBeNull();
  expect(aside.querySelectorAll("li button[aria-pressed]").length).toBe(0);

  click("展开 OpenAI 生图");
  expect(button("收起 OpenAI 生图").getAttribute("aria-expanded")).toBe("true");
  const imageButton = [...aside.querySelectorAll<HTMLButtonElement>("li button")]
    .find(btn => btn.textContent?.includes("GPT Image"));
  expect(imageButton).toBeDefined();
  act(() => imageButton?.click());
  click("编辑模型分类标签");
  const imageRadio = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
    .find(btn => btn.textContent === "生图");
  expect(imageRadio?.getAttribute("aria-checked")).toBe("true");
});

it("reclassifies a model via header tag popover and manages manual category groups", async () => {
  const client = new MockAgentClient();
  await render(client);

  click("编辑模型分类标签");
  const visionToggle = document.querySelector<HTMLButtonElement>('button[aria-label$="支持识图"]')!;
  act(() => visionToggle.click());
  await save();

  const saved = await client.getModelCatalog();
  const gpt6Rules = saved.reasoningRules?.filter(item => item.providerId === "openai" && item.modelKey === "gpt6") ?? [];
  expect(gpt6Rules.length).toBe(2);
  expect(gpt6Rules.every(item => item.modelType === "chat" && JSON.stringify(item.capabilities) === JSON.stringify(["tools"]))).toBe(true);

  act(() => root?.unmount()); root = null; document.body.replaceChildren();
  await render(client);
  click("展开 OpenAI");
  click("展开 OpenAI 对话 · 工具");
  const toolsListItem = [...document.querySelectorAll<HTMLButtonElement>("aside li button")]
    .find(btn => btn.getAttribute("title")?.includes("GPT-6.2 Astra"));
  expect(toolsListItem).toBeDefined();

  click("为 OpenAI 添加分类分组");
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  const pureChatVision = dialog.querySelector<HTMLButtonElement>('button[aria-label$="支持识图"]')!;
  const pureChatTools = dialog.querySelector<HTMLButtonElement>('button[aria-label$="支持工具调用"]')!;
  act(() => pureChatVision.click());
  act(() => pureChatTools.click());
  click("确定");

  const emptyCategoryBtn = button("收起 OpenAI 对话 · 纯文本");
  expect(emptyCategoryBtn.querySelector(".model-tag-pill")?.textContent).toContain("纯对话");
  expect(document.body.textContent).toContain("暂无模型，点击右侧 ＋ 添加");

  click("为 OpenAI 添加对话 · 纯文本模型");
  click("编辑模型分类标签");
  expect(document.body.textContent).toContain("纯文本对话");

  click("编辑分类 OpenAI 对话 · 纯文本");
  const editDialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const sttRadio = [...editDialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(btn => btn.textContent === "语音识别")!;
  act(() => sttRadio.click());
  click("确定");

  expect(button("收起 OpenAI 语音识别")).toBeDefined();
  click("编辑分类 OpenAI 语音识别");
  const editDialog2 = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const ttsRadio = [...editDialog2.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(btn => btn.textContent === "语音合成")!;
  act(() => ttsRadio.click());
  click("确定");

  click("删除分类 OpenAI 语音合成");
  click("确认删除");
  expect([...document.querySelectorAll("button")].some(btn => btn.getAttribute("aria-label")?.includes("OpenAI 语音合成"))).toBe(false);
});
