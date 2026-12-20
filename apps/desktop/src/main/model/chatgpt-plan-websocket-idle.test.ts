import { afterEach, expect, it, vi } from "vitest";
import { ChatGptPlanWebSocketPool, type ChatGptPlanWebSocketPoolOptions } from "./chatgpt-plan-websocket.js";
import { MockWebSocket } from "./chatgpt-plan-websocket.fixture.js";

const minute = 60_000;

class FixtureSocket extends MockWebSocket {
  public readonly frames: Array<{ previous_response_id?: string }> = [];

  public override send(data: string): void {
    const session = this.headers["session-id"];
    this.frames.push(JSON.parse(data) as { previous_response_id?: string });
    const output = session === "empty" ? [] : [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] },
    ];
    const response = { id: session + "-" + this.frames.length, output, status: "completed" };
    queueMicrotask(() => this.emitJson({ type: "response.completed", response }));
  }
}

function fixture(options: ChatGptPlanWebSocketPoolOptions = {}) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const sockets: FixtureSocket[] = [];
  const pool = new ChatGptPlanWebSocketPool({
    ...options,
    createWebSocket: (url, headers) => {
      const socket = new FixtureSocket(url, headers);
      socket.emitOpen();
      sockets.push(socket);
      return socket;
    },
  });
  const send = async (sessionId: string, turn = 1) => {
    const input = [{ role: "user", content: sessionId + " " + "x".repeat(32000) }];
    for (let i = 1; i < turn; i++) {
      input.push({ role: "assistant", content: "ok" }, { role: "user", content: "continue " + i });
    }
    const response = await pool.sendResponse({
      sessionId, accessToken: () => Promise.resolve("fixture"), payload: { store: false, input },
    });
    expect(response).not.toBeNull();
    await response?.text();
  };
  return { sockets, pool, send };
}

afterEach(() => { vi.useRealTimers(); });

it("resumes twenty conversations after a sixteen-minute break and eventually releases idle sessions", async () => {
  const { send, sockets, pool } = fixture();
  try {
    const ids = Array.from({ length: 20 }, (_, i) => "room-" + i);
    await Promise.all(ids.map(id => send(id)));
    await vi.advanceTimersByTimeAsync(16 * minute);
    await Promise.all(ids.map(id => send(id, 2)));
    expect(sockets).toHaveLength(20);
    for (const socket of sockets) {
      expect(socket.frames[1]?.previous_response_id).toBe(socket.headers["session-id"] + "-1");
    }
    await vi.advanceTimersByTimeAsync(20 * minute);
    expect(sockets.every(socket => socket.readyState === 3)).toBe(true);
  } finally { pool.dispose(); }
});

it("evicts a non-continuable connection before useful history when the pool fills", async () => {
  const { send, sockets, pool } = fixture({ maxPoolSize: 2 });
  try {
    await send("warm");
    await send("empty");
    await send("new");
    await send("warm", 2);
    expect(sockets).toHaveLength(3);
    expect(sockets[1]?.readyState).toBe(3);
    expect(sockets[0]?.frames[1]?.previous_response_id).toBe("warm-1");
  } finally { pool.dispose(); }
});

it("keeps the original ten-minute limit for connections without a response to resume", async () => {
  const { send, sockets, pool } = fixture();
  try {
    await send("empty");
    await vi.advanceTimersByTimeAsync(10 * minute);
    expect(sockets[0]?.readyState).toBe(3);
  } finally { pool.dispose(); }
});

it("honors custom idle timeouts and closes idle sockets at their absolute age limit", async () => {
  const { send, sockets, pool } = fixture({ idleTimeoutMs: 4 * minute, maxConnectionAgeMs: 5 * minute });
  try {
    await send("warm");
    await vi.advanceTimersByTimeAsync(3 * minute);
    await send("warm", 2);
    await vi.advanceTimersByTimeAsync(2 * minute);
    expect(sockets[0]?.readyState).toBe(3);
    await send("warm", 3);
    expect(sockets[1]?.frames[0]?.previous_response_id).toBeUndefined();
    await vi.advanceTimersByTimeAsync(4 * minute);
    expect(sockets[1]?.readyState).toBe(3);
  } finally { pool.dispose(); }
});
