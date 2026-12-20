import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { adaptChatGptPlanRequest, createChatGptPlanFetch } from "./chatgpt-plan-fetch.js";

describe("ChatGPT plan Responses transport", () => {
  it("uses the current OAuth token and adapts the Responses request without changing its tools", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: {"type":"response.completed"}\n\n'));
    const accessToken = vi.fn().mockResolvedValue("private-token");
    const send = createChatGptPlanFetch(accessToken, request);
    const tools = [{ type: "function", name: "read_file", parameters: { type: "object" }, strict: false }];

    await send("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer placeholder", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "example-model",
        input: [{ type: "message", role: "system", content: "Instructions" }, { role: "user", content: "Hello" }],
        tools,
        store: true,
        stream: false,
        max_output_tokens: 512,
        previous_response_id: "old-response",
        temperature: 0.5,
      }),
    });

    expect(accessToken).toHaveBeenCalledOnce();
    const init = request.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private-token");
    expect(init?.redirect).toBe("error");
    if (typeof init?.body !== "string") throw new Error("Expected a JSON request body.");
    const body: unknown = JSON.parse(init.body);
    expect(body).toEqual({
      model: "example-model",
      input: [
        { type: "additional_tools", role: "developer", tools },
        { type: "message", role: "developer", content: "Instructions" },
        { role: "user", content: "Hello" },
      ],
      store: false,
      stream: true,
    });
  });

  it.each([false, true])("keeps UUID formats without repeating built-in UUID patterns (ws=%s)", forWebSocket => {
    const { pattern } = z.toJSONSchema(z.uuid());
    expect(pattern).toBeTypeOf("string");
    const id = { type: "string", format: "uuid", pattern, description: "Use an existing ID" };
    const lean = { type: "string", format: "uuid", description: id.description };
    const tool = (name: string, properties: Record<string, unknown>, strict = false) => ({
      type: "function", name, strict, parameters: { type: "object", properties, additionalProperties: false },
    });
    const requests = (field: object) => [
      tool("submit_team_work_item", { teamInstanceId: field, providerId: field, modelId: { type: "string" } }),
      tool("get_team_work_item_status", { workItemId: field }),
      tool("stop_command", { commandId: field }),
      tool("read_command_output", { commandId: field, unrelated: id }),
      tool("wait_for_user_input", { questionIds: { type: "array", items: field, minItems: 1, maxItems: 32 } }),
      tool("mcp__remote__stop_command", { commandId: id }),
      tool("stop_command", { commandId: id }, true),
      tool("stop_command", { commandId: { ...id, pattern: "^custom$" } }),
      tool("stop_command", { commandId: { type: "string", pattern } }),
    ];
    const body = JSON.stringify({ input: [], tools: requests(id), prompt_cache_key: "aster:my-session" });
    const adapted = adaptChatGptPlanRequest(body, { forWebSocket });
    expect(adapted.input).toEqual([{ role: "developer", type: "additional_tools", tools: requests(lean) }]);
    expect(adapted.prompt_cache_key).toBe("my-session");
    expect(JSON.stringify(adapted).length).toBeLessThan(body.length - 800);
  });

  it("keeps workspace scope and session IDs distinct while routing matching catalogs together", async () => {
    const tools = [{ type: "function", name: "read_file", parameters: { type: "object" } }];
    const sessions = [crypto.randomUUID(), crypto.randomUUID()];
    const requests: Record<string, unknown>[] = [];
    const ids: string[] = [];
    for (const id of sessions) {
      const sessionId = "aster:" + id;
      const content = "Shared policies\nCurrent conversation working directory: " + id + "\nAuthorized root: D:/" + id;
      const user = { role: "user", content };
      const send = createChatGptPlanFetch(() => Promise.resolve("test"), fetch, { sessionId, webSocketPool: {
        sendResponse: ({ payload, sessionId }) => {
          ids.push(sessionId);
          requests.push(payload);
          expect(payload.input).toHaveLength(4);
          expect(payload.input.slice(1, 3).map(item => (item as { content: string }).content).join("")).toBe(content);
          expect(payload.input.at(-1)).toEqual(user);
          expect(payload).not.toHaveProperty("previous_response_id");
          return Promise.resolve(new Response());
        },
      } });
      await send("https://api.openai.com/v1/responses", { method: "POST", body: JSON.stringify({
        input: [{ role: "system", content }, user], model: "fixture", prompt_cache_key: sessionId, tools,
      }) });
    }
    expect(ids).toEqual(sessions);
    expect(requests[0]?.prompt_cache_key).toMatch(/^aster-tools-/u);
    expect(requests[0]?.prompt_cache_key).toBe(requests[1]?.prompt_cache_key);
    const changed = adaptChatGptPlanRequest(JSON.stringify({ input: [], model: "fixture",
      prompt_cache_key: "aster:" + sessions[0], tools: [{ ...tools[0], name: "new_tool" }] }));
    expect(changed.prompt_cache_key).not.toBe(requests[0]?.prompt_cache_key);
  });

  it("never obtains or sends credentials to an untrusted destination", async () => {
    const request = vi.fn<typeof fetch>();
    const accessToken = vi.fn().mockResolvedValue("private-token");
    const send = createChatGptPlanFetch(accessToken, request);
    await expect(send("https://example.test/v1/responses", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(accessToken).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("reports a usage-limit failure delivered after the stream opens", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n',
    ));
    const send = createChatGptPlanFetch(() => Promise.resolve("private-token"), request);
    const response = await send("https://api.openai.com/v1/responses", {
      method: "POST", body: JSON.stringify({ input: [{ role: "user", content: "Hi" }] }),
    });
    const result = response.text();
    await expect(result).rejects.toHaveProperty("status", 429);
    await expect(result).rejects.toThrow(/管理用量/u);
  });
});
