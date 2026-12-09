import { describe, expect, it } from "vitest";

import type { ModelProfile } from "@agent/protocol";

import {
  defaultCollapsedProviderIds,
  groupProvidersByAuthentication,
} from "./model-profile-picker.js";

const models = [
  { modelId: "model-a", providerId: "provider-a" },
  { modelId: "model-b", providerId: "provider-b" },
  { modelId: "model-b-2", providerId: "provider-b" },
] as ModelProfile[];

describe("model profile picker default expansion", () => {
  it("keeps only the selected model provider expanded", () => {
    expect([
      ...defaultCollapsedProviderIds(models, "provider-b", "model-b"),
    ]).toEqual(["provider-a"]);
  });

  it("collapses every provider when the selection is unavailable", () => {
    expect([
      ...defaultCollapsedProviderIds(models, "provider-b", "missing-model"),
    ]).toEqual(["provider-a", "provider-b"]);
  });
});

describe("groupProvidersByAuthentication", () => {
  it("groups account providers before API key providers while preserving order", () => {
    const categories = groupProvidersByAuthentication([
      { id: "openai", name: "OpenAI API" },
      { authentication: "chatgpt" as const, id: "chatgpt-1", name: "ChatGPT Team" },
      { id: "deepseek", name: "DeepSeek" },
      { authentication: "chatgpt" as const, id: "chatgpt-2", name: "ChatGPT Plus" },
    ]);

    expect(categories).toEqual([
      {
        key: "account",
        label: "账号登录",
        providers: [
          { authentication: "chatgpt", id: "chatgpt-1", name: "ChatGPT Team" },
          { authentication: "chatgpt", id: "chatgpt-2", name: "ChatGPT Plus" },
        ],
      },
      {
        key: "api-key",
        label: "API Key",
        providers: [
          { id: "openai", name: "OpenAI API" },
          { id: "deepseek", name: "DeepSeek" },
        ],
      },
    ]);
  });

  it("omits empty categories for API-key-only or account-only providers", () => {
    type ProviderStub = {
      authentication?: ModelProfile["providerAuthentication"];
      id: string;
      name: string;
    };
    const apiKeyOnly: ProviderStub[] = [{ id: "openai", name: "OpenAI API" }];
    expect(groupProvidersByAuthentication(apiKeyOnly)).toEqual([
      {
        key: "api-key",
        label: "API Key",
        providers: [{ id: "openai", name: "OpenAI API" }],
      },
    ]);

    const accountOnly: ProviderStub[] = [
      { authentication: "chatgpt", id: "chatgpt-1", name: "ChatGPT" },
    ];
    expect(groupProvidersByAuthentication(accountOnly)).toEqual([
      {
        key: "account",
        label: "账号登录",
        providers: [{ authentication: "chatgpt", id: "chatgpt-1", name: "ChatGPT" }],
      },
    ]);
  });
});
