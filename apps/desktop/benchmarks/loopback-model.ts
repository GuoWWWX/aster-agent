import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

// Exercise the actual streaming provider adapter without contacting an external service.
export async function startBenchmarkModel(commands: boolean) {
  const api = createServer((request, response) => {
    void answer(request, response, commands).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    api.once("error", reject);
    api.listen(0, "127.0.0.1", resolve);
  });
  const address = api.address();
  if (!address || typeof address === "string") throw new Error("Benchmark endpoint missing");
  return {
    baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    close() {
      api.closeAllConnections();
      api.close();
    },
  };
}

async function answer(request: IncomingMessage, response: ServerResponse, commands: boolean) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  const text = Buffer.concat(chunks).toString("utf8");
  const id = /test-case-(\d+)/u.exec(text)?.[1];
  if (!id) { response.writeHead(400).end(); return; }
  const body = JSON.parse(text) as { messages: { role: string }[] };
  const turn = body.messages.filter(message => message.role === "tool").length;
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (delta: object, reason: string | null = null) => {
    const frame = { id: "chatcmpl-" + id, object: "chat.completion.chunk", created: 1, model: "gpt-4o",
      choices: [{ index: 0, delta, finish_reason: reason }] };
    response.write("data: " + JSON.stringify(frame) + "\n\n");
  };
  if (turn < 3) {
    const args = commands ? { command: "Write-Output " + (turn + 1) } : { path: "sample.txt" };
    send({ role: "assistant", content: null, tool_calls: [{
      type: "function", index: 0, id: "call_" + id + "_" + turn,
      function: { name: commands ? "run_command" : "read_file", arguments: JSON.stringify(args) },
    }] });
    send({}, "tool_calls");
  } else {
    for (let i = 0; i < 20; i++) send({ ...(i === 0 ? { role: "assistant" } : {}), content: "abcd" });
    send({}, "stop");
  }
  response.end("data: [DONE]\n\n");
}
