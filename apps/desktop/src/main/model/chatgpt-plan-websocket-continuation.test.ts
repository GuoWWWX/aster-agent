import { expect, it } from "vitest";
import { CLOSED_CHECKLIST_CONTEXT, runtimeProgressByUser } from "./model-runtime-context.js";
import { buildWebSocketCreatePayload, type ChatGptWsContinuationState } from "./chatgpt-plan-websocket-continuation.js";

const assistant = (content: string) => ({ role: "assistant", content });
const user = (content: string) => ({ role: "user", content });
const initial = [user("x".repeat(32_000))];
const permission = "permission: ask";
const directory = "team directory";
const memory = "topic memory";
const original = [permission, directory, memory];

function build(history: unknown[], tail: string[], previous: ChatGptWsContinuationState | null = null) {
  return buildWebSocketCreatePayload(previous, { store: false, model: "fixture", input: [...history, ...tail.map(assistant)] }, tail);
}

function completed(frame: ReturnType<typeof build>, responseId: string) {
  return {
    ...frame.input, nonInputKey: frame.nonInputKey, responseId,
    outputItems: [{ type: "message", role: "assistant", content: "ok" }],
  };
}

it("appends new references once, retaining every earlier snapshot across follow-ups", () => {
  const first = completed(build(initial, original), "first");
  const followUp = [...initial, assistant("ok"), user("next")];
  const expanded = [permission, "skill", directory, "new tasks", memory];
  const second = build(followUp, expanded, first);
  expect(second.usedPreviousResponseId).toBe(true);
  expect(second.body.input).toEqual([user("next"), assistant("skill"), assistant("new tasks")]);
  const third = build([...followUp, assistant("ok"), user("again")], expanded, completed(second, "second"));
  expect(third.body.previous_response_id).toBe("second");
  expect(third.body.input).toEqual([user("again")]);
});

it.each([
  ["changed permission", ["permission: read-only", directory, memory]],
  ["removed directory", [permission, memory]],
  ["replaced directory", [permission, "new roster", memory]],
  ["changed memory with additions", [permission, "skill", directory, "updated"]],
  ["reordered snapshots", [permission, memory, directory]],
] as const)("sends the full current context for %s", (_, tail) => {
  const history = [...initial, assistant("ok"), user("next")];
  const next = build(history, [...tail], completed(build(initial, original), "first"));
  expect(next.usedPreviousResponseId).toBe(false);
  expect(next.body.input).toEqual([...history, ...tail.map(assistant)]);
});

it("does not treat a tool reply or an unmarked assistant message as a runtime addition", () => {
  const call = { type: "function_call", name: "read", arguments: "{}", call_id: "id" };
  const first = { ...completed(build(initial, original), "first"), outputItems: [call] };
  const output = { type: "function_call_output", call_id: "id", output: "data" };
  const followUp = [...initial, call, output, assistant("authored by model")];
  const next = build(followUp, [permission, "skill", directory, memory], first);
  expect(next.body.input).toEqual([output, assistant("authored by model"), assistant("skill")]);
  expect(build([...initial, { ...call, call_id: "other" }, output], [...original, "skill"], first)
    .usedPreviousResponseId).toBe(false);
});

it("continues a consecutive encrypted output group when the adapter replays only the exact last block", () => {
  const one = { type: "reasoning", id: "one", summary: [], encrypted_content: "sealed-one" };
  const two = { ...one, id: "two", encrypted_content: "sealed-two" };
  const call = { type: "function_call", name: "read_file", call_id: "call-1", arguments: '{"path":"a"}' };
  const reply = { type: "function_call_output", call_id: "call-1", output: "ok" };
  const base = completed(build(initial, original), "previous");
  const state = { ...base, outputItems: [one, two, call] };
  const follow = (replay: unknown[], responses: ChatGptWsContinuationState["outputItems"] = state.outputItems) =>
    build([...initial, ...replay, call, reply], original, { ...state, outputItems: responses });
  expect(follow([one, two]).body.input).toEqual([reply]);
  expect(follow([two]).body.input).toEqual([reply]);
  expect(follow([]).usedPreviousResponseId).toBe(false);
  expect(follow([one]).usedPreviousResponseId).toBe(false);
  expect(follow([{ ...two, encrypted_content: "different" }]).usedPreviousResponseId).toBe(false);
  expect(follow([{ ...two, id: "other" }]).usedPreviousResponseId).toBe(false);
  expect(follow([two], [one, { type: "message", role: "assistant", content: "missing" }, two, call]).usedPreviousResponseId).toBe(false);
  expect(follow([{ ...one, id: "different" }, two]).usedPreviousResponseId).toBe(false);
  expect(build([...initial, two, { ...call, name: "other" }, reply], original, state).usedPreviousResponseId).toBe(false);
});

it("skips only verified transient progress after close, keeping identical user text and all tool outputs", () => {
  const text = "[Progress reminder] Verify the numbers.";
  const message = { role: "user" as const, content: text, attachments: [], toolCalls: [], toolCallId: null };
  const hints = runtimeProgressByUser([message, { ...message, runtimeProgress: true }]);
  const call = { type: "function_call", call_id: "1", name: "run_command", arguments: "{}" };
  const receipt = { type: "function_call_output", call_id: "1", output: "56" };
  const tail = [permission, CLOSED_CHECKLIST_CONTEXT];
  const first = [user(text), call, receipt, user(text), ...tail.map(assistant)];
  const frame = (marks?: ReadonlyMap<number, string>) => completed(buildWebSocketCreatePayload(null,
    { input: first, store: false, model: "fixture" }, tail, marks), "previous");
  const history = [user(text), call, receipt, assistant("ok"), user("again")];
  expect(build(history, [permission], frame(hints)).body.input).toEqual([user("again")]);
  expect(build(history, [permission], frame()).usedPreviousResponseId).toBe(false);
  expect(build(history.slice(1), [permission], frame(hints)).usedPreviousResponseId).toBe(false);
  expect(build(history, ["permission: new"], frame(hints)).usedPreviousResponseId).toBe(false);
  expect(build(history, [permission], frame(new Map([[1, "different"]]))).usedPreviousResponseId).toBe(false);
  expect(build([user(text), call, { ...receipt, output: "changed" }, ...history.slice(3)], [permission], frame(hints))
    .usedPreviousResponseId).toBe(false);
});
