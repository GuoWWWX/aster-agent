// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import type { ConversationContextUsage } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";

import { ContextUsageIndicator } from "../../plugins/usage-telemetry/context-usage-ring.js";
import { ProviderCacheStatus } from "../../plugins/usage-telemetry/telemetry-capsule.js";
import {
  getContextUsageRows,
  providerCacheInlineMetrics,
  providerCacheLabel,
} from "../../plugins/usage-telemetry/usage-telemetry-metrics.js";

function usage(overrides: Partial<ConversationContextUsage> = {}): ConversationContextUsage {
  return {
    compressionMode: "percentage",
    compressionThresholdTokens: 80_000,
    estimatedAttachmentTokens: 0,
    estimatedConversationTokens: 1_400,
    estimatedInputTokens: 4_100,
    estimatedReferenceTokens: 0,
    estimatedSkillCatalogTokens: 200,
    estimatedSystemTokens: 2_000,
    estimatedTaskListTokens: 100,
    estimatedToolDefinitionTokens: 500,
    estimatedToolTokens: 200,
    historyCharacters: 4_800,
    includedMessageCount: 6,
    omittedMessageCount: 4,
    outputReserveTokens: 8_192,
    skillReserveTokens: 300,
    ...overrides,
  };
}

let root: Root | null = null;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe("getContextUsageRows", () => {
  it("groups context usage with indentation-only hierarchy", () => {
    const rows = getContextUsageRows(usage());

    expect(rows).toMatchObject([
      { label: "系统上下文", level: 0, tokens: 2_200 },
      { label: "基础系统提示词", level: 1, tokens: 1_400 },
      { label: "内置工具", level: 1, tokens: 500 },
      { label: "MCP 工具", level: 1, tokens: 0 },
      { label: "Skill 目录", level: 1, tokens: 200 },
      { label: "当前待办清单", level: 1, tokens: 100 },
      { label: "当前有效会话", level: 0, tokens: 1_600 },
      { label: "对话文本与压缩摘要", level: 1, tokens: 1_400 },
      { label: "工具调用与结果", level: 1, tokens: 200 },
      { label: "文件、图片与引用", level: 1, tokens: 0 },
      { label: "预留容量", level: 0, tokens: 8_492 },
      { label: "模型回复", level: 1, tokens: 8_192 },
      { label: "Skill 加载", level: 1, tokens: 300 },
    ]);
  });

  it("combines selected files, images, and references in the conversation detail", () => {
    const rows = getContextUsageRows(usage({
      estimatedAttachmentTokens: 140,
      estimatedReferenceTokens: 360,
    }));

    expect(rows.find((row) => row.label === "文件、图片与引用"))
      .toMatchObject({ level: 1, tokens: 500 });
  });
});

describe("providerCacheLabel", () => {
  it("shows the latest provider-reported cache hit rate", () => {
    expect(providerCacheLabel(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 650,
          hitRate: 0.65,
          inputTokens: 1_000,
          reportedRequestCount: 2,
          requestCount: 2,
        },
        latest: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 800,
          hitRate: 0.8,
          inputTokens: 1_000,
          outputTokens: 120,
          trendDelta: 0.2,
        },
      },
    }))).toBe("缓存 80%");
  });

  it("distinguishes missing cache details from a zero-percent hit", () => {
    expect(providerCacheLabel(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 0,
          hitRate: null,
          inputTokens: 0,
          reportedRequestCount: 0,
          requestCount: 1,
        },
        latest: {
          cacheCreationInputTokens: null,
          cachedInputTokens: null,
          hitRate: null,
          inputTokens: 100,
          outputTokens: 20,
          trendDelta: null,
        },
      },
    }))).toBe("缓存未上报");
    expect(providerCacheLabel(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 0,
          hitRate: 0,
          inputTokens: 100,
          reportedRequestCount: 1,
          requestCount: 1,
        },
        latest: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 0,
          hitRate: 0,
          inputTokens: 100,
          outputTokens: 20,
          trendDelta: 0,
        },
      },
    }))).toBe("缓存 0%");
  });
});

describe("providerCacheInlineMetrics", () => {
  it("shows exact reported token counts and preserves a small nonzero cache rate", () => {
    const current = usage({ providerCache: {
      cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 2, hitRate: 2 / 123_456,
        inputTokens: 123_456, reportedRequestCount: 1, requestCount: 1 },
      latest: { cacheCreationInputTokens: 0, cachedInputTokens: 2, hitRate: 2 / 123_456,
        inputTokens: 123_456, outputTokens: 9_876, trendDelta: null },
    } });
    const metrics = providerCacheInlineMetrics(current);
    expect(metrics.find(metric => metric.kind === "input")?.value).toBe("123,456");
    expect(metrics.find(metric => metric.kind === "output")?.value).toBe("9,876");
    expect(metrics.find(metric => metric.label === "本次命中率")?.value).toBe("<0.1%");
  });

  it.each([[0, "0%"], [0.0005, "<0.1%"], [0.001, "0.1%"], [0.14256, "14.3%"], [0.8, "80%"], [0.9992, "99.9%"]] as const)(
    "limits cache hit rates to one decimal place (%s)", (hitRate, value) => {
      const current = usage({ providerCache: {
        cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 0, hitRate,
          inputTokens: 100, reportedRequestCount: 1, requestCount: 1 },
        latest: { cacheCreationInputTokens: 0, cachedInputTokens: 0, hitRate,
          inputTokens: 100, outputTokens: 20, trendDelta: null },
      } });
      const metrics = providerCacheInlineMetrics(current);
      expect(metrics.find(metric => metric.label === "本次命中率")?.value).toBe(value);
      expect(metrics.find(metric => metric.label === "平均命中率")?.value).toBe(value);
    },
  );

  it("distinguishes missing cache details from a reported zero hit rate", () => {
    const current = usage({ providerCache: {
      cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 0, hitRate: null,
        inputTokens: 0, reportedRequestCount: 0, requestCount: 1 },
      latest: { cacheCreationInputTokens: null, cachedInputTokens: null, hitRate: null,
        inputTokens: 2_000, outputTokens: 200, trendDelta: null },
    } });
    expect(providerCacheInlineMetrics(current).find(metric => metric.label === "本次命中率")?.value).toBe("未上报");
    expect(providerCacheInlineMetrics(current).find(metric => metric.label === "平均命中率")?.value).toBe("未上报");
  });

  it.each([[undefined, "-- tok/s"], [null, "-- tok/s"], [0, "0.0 tok/s"], [12.34, "12.3 tok/s"], [31_000 / 5197, "6.0 tok/s"]] as const)(
    "formats server output throughput without substituting missing values: %s", (speed, value) => {
      const current = usage({ providerCache: {
        cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 0, hitRate: null,
          inputTokens: 0, reportedRequestCount: 0, requestCount: 0 },
        latest: null, outputTokensPerSecond: speed,
      } });
      expect(providerCacheInlineMetrics(current).find((metric) => metric.kind === "throughput")).toMatchObject({ value });
    },
  );
  it.each([[undefined, "--"], [0, "0ms"], [250, "250ms"], [1250, "1.25s"]] as const)("formats first-token latency independently of usage: %s", (latency, value) => {
    const current = usage({ providerCache: {
      cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 0, hitRate: null,
        inputTokens: 0, reportedRequestCount: 0, requestCount: 0 },
      latest: null,
      ...(latency === undefined ? {} : { firstTokenLatencyMs: latency }),
    } });
    expect(providerCacheInlineMetrics(current)[0]).toMatchObject({ label: "首字", value });
  });
  it.each([0, 0.8])("does not substitute a previous rate for missing current usage (%s)", (previous) => {
    const current = usage({ providerCache: {
      lastReportedHitRate: previous,
      cumulative: { cacheCreationInputTokens: 0, cachedInputTokens: 80, hitRate: 0.8,
        inputTokens: 100, reportedRequestCount: 1, requestCount: 2 },
      latest: { cacheCreationInputTokens: null, cachedInputTokens: null, hitRate: null,
        inputTokens: 200, outputTokens: 69, trendDelta: null },
    } });
    expect(providerCacheLabel(current)).toBe(`上次缓存 ${previous * 100}%`);
    expect(providerCacheInlineMetrics(current)).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "发送", value: "200" }),
      expect.objectContaining({ label: "返回", value: "69" }),
      expect.objectContaining({ label: "本次命中率", value: "未上报" }),
    ]));
    if (current.providerCache?.latest) current.providerCache.latest.hitRate = 0.54;
    expect(providerCacheInlineMetrics(current).find((metric) => metric.label === "本次命中率")).toMatchObject({ value: "54%" });
    if (current.providerCache?.latest) current.providerCache.latest.hitRate = 0;
    expect(providerCacheInlineMetrics(current).find((metric) => metric.label === "本次命中率")).toMatchObject({ value: "0%" });
  });

  it("shows the latest input, output, cache rate, and weighted average with status tones", () => {
    expect(providerCacheInlineMetrics(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 1_300,
          hitRate: 0.65,
          inputTokens: 2_000,
          reportedRequestCount: 2,
          requestCount: 2,
        },
        latest: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 800,
          hitRate: 0.8,
          inputTokens: 1_000,
          outputTokens: 120,
          trendDelta: 0.2,
        },
      },
    }))).toEqual([
      { kind: "latency", label: "首字", shortLabel: "首字", tone: "neutral", value: "--" },
      { kind: "input", label: "发送", shortLabel: "发送", tone: "success", value: "1,000" },
      { kind: "output", label: "返回", shortLabel: "返回", tone: "danger", value: "120" },
      { kind: "throughput", label: "速度", shortLabel: "速度", tone: "neutral", value: "-- tok/s" },
      { kind: "cache", label: "本次命中率", shortLabel: "本次", tone: "good", value: "80%" },
      { kind: "cache", label: "平均命中率", shortLabel: "平均", tone: "warning", value: "65%" },
    ]);
  });

  it("shows a reported cache write separately from the missing read rate", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(createElement(TooltipProvider, null, createElement(ProviderCacheStatus, {
        usage: usage({ providerCache: {
          cumulative: { cacheCreationInputTokens: 24, cachedInputTokens: 0, hitRate: null,
            inputTokens: 0, reportedRequestCount: 0, requestCount: 1 },
          latest: { cacheCreationInputTokens: 24, cachedInputTokens: null, hitRate: null,
            inputTokens: 100, outputTokens: 10, trendDelta: null },
        } }),
      })));
    });
    act(() => { container.querySelector<HTMLButtonElement>('[data-telemetry-trigger="true"]')?.click(); });
    expect(document.body.querySelector('[data-cache-detail="本次命中率"]')?.textContent).toBe("未上报");
    expect(document.body.textContent).toContain("本次写入 24 tokens");
    expect(document.body.textContent).toContain("读缓存上报 0/1 次");
  });

  it("renders a single telemetry capsule trigger that opens the unified performance dashboard", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(createElement(TooltipProvider, null, createElement(ProviderCacheStatus, {
        usage: usage({
          providerCache: {
            cumulative: {
              cacheCreationInputTokens: 0,
              cachedInputTokens: 1_700,
              hitRate: 0.85,
              inputTokens: 2_000,
              reportedRequestCount: 2,
              requestCount: 2,
            },
            firstTokenLatencyMs: 250,
            latest: {
              cacheCreationInputTokens: 0,
              cachedInputTokens: 960,
              hitRate: 0.96,
              inputTokens: 1_000,
              outputTokens: 120,
              trendDelta: 0.2,
            },
            outputTokensPerSecond: 44.2,
          },
        }),
      })));
    });

    const triggers = container.querySelectorAll<HTMLButtonElement>('button[data-telemetry-trigger="true"]');
    expect(triggers).toHaveLength(1);
    const trigger = triggers[0]!;
    const speedSegment = container.querySelector('[data-cache-metric="速度"]');
    const cacheSegment = container.querySelector('[data-cache-metric="本次命中率"]');
    expect(speedSegment).not.toBeNull();
    expect(cacheSegment).not.toBeNull();
    expect(speedSegment?.querySelector("svg")).not.toBeNull();
    expect(cacheSegment?.querySelector("svg")).not.toBeNull();
    expect(speedSegment?.textContent).toBe("44.2 tok/s");
    expect(cacheSegment?.textContent).toBe("96%");
    expect(cacheSegment?.getAttribute("data-tone")).toBe("success");
    expect(trigger.textContent).not.toContain("速度");
    expect(trigger.textContent).not.toContain("首字");
    expect(trigger.textContent).not.toContain("本次");
    expect(trigger.textContent).not.toContain("平均");
    expect(trigger.textContent).not.toContain("发送");
    expect(trigger.textContent).not.toContain("返回");
    expect(trigger.getAttribute("aria-label")).toContain("本次平均输出速度（含首字等待） 44.2 tok/s");
    expect(trigger.getAttribute("aria-label")).toContain("发送 1,000");
    expect(trigger.getAttribute("aria-label")).toContain("返回 120");
    expect(trigger.getAttribute("aria-label")).toContain("本次命中率 96%");
    expect(trigger.getAttribute("aria-label")).toContain("平均命中率 85%");
    expect(container.querySelector('[data-cache-metric="平均命中率"]')).toBeNull();

    act(() => { trigger.click(); });
    expect(document.body.querySelector('[data-cache-detail="速度"]')?.textContent).toBe("44.2 tok/s");
    expect(document.body.querySelector('[data-cache-detail="首字"]')?.textContent).toBe("250ms");
    expect(document.body.querySelector('[data-cache-detail="首字"] svg')).not.toBeNull();
    expect(document.body.querySelector('[data-cache-detail="本次命中率"]')?.textContent).toBe("96%");
    expect(document.body.querySelector('[data-cache-detail="平均命中率"]')?.textContent).toBe("85%");
    expect(document.body.querySelector('.usage-telemetry-kpi-card__delta[data-trend="positive"]')?.textContent).toBe("+20%");
    expect(document.body.querySelector('[data-token-direction="up"][data-tone="success"]')?.textContent).toBe("1,000 tokens");
    expect(document.body.querySelector('[data-token-direction="down"][data-tone="danger"]')?.textContent).toBe("120 tokens");
    expect(document.body.querySelector('[data-token-direction="up"] svg')?.getAttribute("class")).toContain("usage-telemetry-tone--success");
    expect(document.body.querySelector('[data-token-direction="down"] svg')?.getAttribute("class")).toContain("usage-telemetry-tone--danger");
    expect(document.body.textContent).toContain("统计输入 2,000 · 累计命中 1,700 · 读缓存上报 2/2 次");
  });

  it("supports configurable inline telemetry segments via plugin config", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const sampleUsage = usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 800,
          hitRate: 0.8,
          inputTokens: 1_000,
          reportedRequestCount: 1,
          requestCount: 1,
        },
        firstTokenLatencyMs: 320,
        latest: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 800,
          hitRate: 0.8,
          inputTokens: 1_200,
          outputTokens: 340,
          trendDelta: null,
        },
        outputTokensPerSecond: 31.5,
      },
    });

    act(() => {
      root?.render(createElement(TooltipProvider, null, createElement(ProviderCacheStatus, {
        config: {
          hideZeroContextItems: true,
          showCacheHitRate: false,
          showContextRing: true,
          showFirstTokenLatency: true,
          showSpeed: false,
          showTokenCount: true,
          telemetryPlacement: "composer",
        },
        placement: "composer",
        usage: sampleUsage,
      })));
    });

    expect(container.querySelector('[data-cache-metric="速度"]')).toBeNull();
    expect(container.querySelector('[data-cache-metric="本次命中率"]')).toBeNull();
    expect(container.querySelector('[data-cache-metric="首字"]')?.textContent).toBe("320ms");
    expect(container.querySelector('[data-cache-metric="Token"]')?.textContent).toContain("1.2K");
    expect(container.querySelector('[data-cache-metric="Token"]')?.textContent).toContain("340");

    act(() => {
      root?.render(createElement(TooltipProvider, null, createElement(ProviderCacheStatus, {
        config: {
          hideZeroContextItems: true,
          showCacheHitRate: false,
          showContextRing: true,
          showFirstTokenLatency: false,
          showSpeed: false,
          showTokenCount: false,
          telemetryPlacement: "header",
        },
        usage: sampleUsage,
      })));
    });
    expect(container.querySelector('[data-telemetry-trigger="true"]')).toBeNull();
  });

  it("hides zero-token context sub-rows by default and expands them on toggle", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(createElement(ContextUsageIndicator, {
        contextWindowTokens: 128_000,
        hideZeroItems: true,
        modelName: "Fable",
        usage: usage(),
      }));
    });

    const ringTrigger = container.querySelector<HTMLButtonElement>(".context-usage-indicator__trigger");
    expect(ringTrigger).not.toBeNull();

    act(() => { ringTrigger?.click(); });
    expect(document.body.textContent).toContain("系统上下文");
    expect(document.body.textContent).not.toContain("MCP 工具");
    expect(document.body.textContent).not.toContain("文件、图片与引用");
    const toggleBtn = document.body.querySelector<HTMLButtonElement>(".usage-telemetry-zero-toggle");
    expect(toggleBtn?.textContent).toBe("展开 2 项 0 Token 分类");

    act(() => { toggleBtn?.click(); });
    expect(document.body.textContent).toContain("MCP 工具");
    expect(document.body.textContent).toContain("文件、图片与引用");
    expect(document.body.querySelector(".usage-telemetry-zero-toggle")?.textContent).toBe("收起 0 Token 分类");
  });

  it("keeps directional arrow colors while unavailable values stay neutral", () => {
    expect(providerCacheInlineMetrics(null)).toEqual([
      { kind: "latency", label: "首字", shortLabel: "首字", tone: "neutral", value: "--" },
      { kind: "input", label: "发送", shortLabel: "发送", tone: "success", value: "--" },
      { kind: "output", label: "返回", shortLabel: "返回", tone: "danger", value: "--" },
      { kind: "throughput", label: "速度", shortLabel: "速度", tone: "neutral", value: "-- tok/s" },
      { kind: "cache", label: "本次命中率", shortLabel: "本次", tone: "neutral", value: "--" },
      { kind: "cache", label: "平均命中率", shortLabel: "平均", tone: "neutral", value: "--" },
    ]);
  });

  it("uses a danger tone for a low cache rate without confusing zero with missing data", () => {
    expect(providerCacheInlineMetrics(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 0,
          hitRate: 0,
          inputTokens: 2_000,
          reportedRequestCount: 2,
          requestCount: 2,
        },
        latest: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: 790,
          hitRate: 0.79,
          inputTokens: 1_000,
          outputTokens: 120,
          trendDelta: -0.15,
        },
      },
    }))).toEqual([
      { kind: "latency", label: "首字", shortLabel: "首字", tone: "neutral", value: "--" },
      { kind: "input", label: "发送", shortLabel: "发送", tone: "success", value: "1,000" },
      { kind: "output", label: "返回", shortLabel: "返回", tone: "danger", value: "120" },
      { kind: "throughput", label: "速度", shortLabel: "速度", tone: "neutral", value: "-- tok/s" },
      { kind: "cache", label: "本次命中率", shortLabel: "本次", tone: "caution", value: "79%" },
      { kind: "cache", label: "平均命中率", shortLabel: "平均", tone: "danger", value: "0%" },
    ]);
  });

  it("uses gradual cache colors at the 90, 80, 70, and 60 percent boundaries", () => {
    const cacheToneAt = (hitRate: number | null) => providerCacheInlineMetrics(usage({
      providerCache: {
        cumulative: {
          cacheCreationInputTokens: 0,
          cachedInputTokens: hitRate === null ? 0 : Math.round(hitRate * 1_000),
          hitRate,
          inputTokens: hitRate === null ? 0 : 1_000,
          reportedRequestCount: hitRate === null ? 0 : 1,
          requestCount: 1,
        },
        latest: {
          cacheCreationInputTokens: hitRate === null ? null : 0,
          cachedInputTokens: hitRate === null ? null : Math.round(hitRate * 1_000),
          hitRate,
          inputTokens: 1_000,
          outputTokens: 120,
          trendDelta: null,
        },
      },
    })).find((metric) => metric.label === "本次命中率")?.tone;

    expect(cacheToneAt(0.9)).toBe("success");
    expect(cacheToneAt(0.8)).toBe("good");
    expect(cacheToneAt(0.7)).toBe("caution");
    expect(cacheToneAt(0.6)).toBe("warning");
    expect(cacheToneAt(0.59)).toBe("danger");
    expect(cacheToneAt(null)).toBe("neutral");
  });
});
