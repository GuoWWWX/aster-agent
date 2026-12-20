import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import { buildWebSocketCreatePayload } from "../src/main/model/chatgpt-plan-websocket-continuation.js";
import { requestFingerprint } from "../src/main/model/request-fingerprint.js";

function measure(run: () => unknown) {
  const samples: number[] = [];
  for (let index = 0; index < 61; index++) {
    const start = performance.now();
    run();
    const elapsed = performance.now() - start;
    if (index >= 10) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: samples[25], p95Ms: samples[48] };
}

it("measures continuation checks and diagnostics independently on a long history", () => {
  const history = Array.from({ length: 200 }, (_, i) => ({
    role: "user", content: [{ type: "input_text", text: "word ".repeat(600) + i }],
  }));
  const fields = { store: false, model: "fixture" } as const;
  const initial = buildWebSocketCreatePayload(null, { ...fields, input: history });
  const previous = {
    ...initial.input, nonInputKey: initial.nonInputKey, responseId: "resp",
    outputItems: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] }],
  };
  const suffix = [{ role: "assistant", content: "done" }, { role: "user", content: "next" }];
  const replay = JSON.parse(JSON.stringify(history)) as typeof history;
  const next = { ...fields, input: [...replay, ...suffix] };
  const build = () => buildWebSocketCreatePayload(previous, next);
  expect(build().body.input).toEqual([suffix[1]]);
  const body = JSON.stringify(next);
  const fingerprint = () => requestFingerprint(body);
  expect(fingerprint()?.messageCount).toBe(202);
  console.log({ continuation: measure(build), fingerprint: measure(fingerprint) });

  const last = replay.at(-1);
  if (!last) throw new Error("Expected a history entry");
  next.input[199] = { content: last.content, role: last.role };
  expect(build().usedPreviousResponseId).toBe(true);
  next.input[199] = { role: last.role, content: [{ type: "input_text", text: "changed" }] };
  expect(build().usedPreviousResponseId).toBe(false);
});
