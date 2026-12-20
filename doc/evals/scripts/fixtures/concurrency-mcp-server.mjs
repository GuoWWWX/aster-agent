import { createInterface } from "node:readline";

const notes = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildLargeDoc(docId) {
  const lines = [];
  for (let i = 1; i <= 1200; i++) {
    if (i === 250) {
      lines.push(`Line ${String(i).padStart(4, "0")}: [${docId}] MARKER_ALPHA: CLAUSE-250-DELTA-7741`);
    } else if (i === 700) {
      lines.push(`Line ${String(i).padStart(4, "0")}: [${docId}] MARKER_BETA: CLAUSE-700-SIGMA-3892`);
    } else if (i === 1150) {
      lines.push(`Line ${String(i).padStart(4, "0")}: [${docId}] MARKER_GAMMA: CLAUSE-1150-OMEGA-9054`);
    } else {
      lines.push(
        `Line ${String(i).padStart(4, "0")}: Standard commercial legal clause text for ${docId}, paragraph ${i}, governing representations and warranties.`,
      );
    }
  }
  return lines.join("\n");
}

const TOOLS = [
  {
    name: "slow_read",
    description:
      "Read a named configuration entry with simulated remote I/O latency. Safe, idempotent, read-only lookup.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Entry key to fetch." },
        delayMs: {
          type: "number",
          description: "Optional simulated latency in ms (100-5000, default 1200).",
        },
      },
      required: ["key"],
      additionalProperties: false,
    },
  },
  {
    name: "fetch_large_doc",
    description:
      "Fetch the full multi-line text of a large agreement document by docId (approx 1,200 lines).",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        docId: { type: "string", description: "Document identifier to retrieve." },
      },
      required: ["docId"],
      additionalProperties: false,
    },
  },
  {
    name: "append_note",
    description: "Append a state-mutating audit note to the in-memory log.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", description: "Note text to append." },
      },
      required: ["note"],
      additionalProperties: false,
    },
  },
];

async function handleRequest(req) {
  if (req.method === "initialize") {
    return {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "concurrency-mcp", version: "1.0.0" },
    };
  }
  if (req.method === "tools/list") {
    return { tools: TOOLS };
  }
  if (req.method === "tools/call") {
    const toolName = req.params?.name;
    const args = req.params?.arguments ?? {};
    if (toolName === "slow_read") {
      const key = String(args.key ?? "");
      const rawDelay = typeof args.delayMs === "number" ? args.delayMs : 1200;
      const delayMs = Math.min(5000, Math.max(100, rawDelay));
      const startedAt = Date.now();
      await sleep(delayMs);
      const finishedAt = Date.now();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              key,
              value: `VAL_${key.toUpperCase()}`,
              startedAt,
              finishedAt,
              durationMs: finishedAt - startedAt,
            }),
          },
        ],
      };
    }
    if (toolName === "fetch_large_doc") {
      const docId = String(args.docId ?? "contract-2026");
      const fullDoc = buildLargeDoc(docId);
      return {
        content: [{ type: "text", text: fullDoc }],
        structuredContent: {
          docId,
          lineCount: 1200,
          text: fullDoc,
        },
      };
    }
    if (toolName === "append_note") {
      const note = String(args.note ?? "");
      const startedAt = Date.now();
      await sleep(400);
      const finishedAt = Date.now();
      notes.push(note);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              seq: notes.length,
              note,
              startedAt,
              finishedAt,
            }),
          },
        ],
      };
    }
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${String(toolName)}` }],
    };
  }
  return {};
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (req.id === undefined) {
    // Notification (e.g. notifications/initialized) - no response expected.
    return;
  }
  // Important: dispatch asynchronously without blocking rl so concurrent MCP calls overlap!
  Promise.resolve()
    .then(() => handleRequest(req))
    .then((result) => {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: req.id, result })}\n`);
    })
    .catch((error) => {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message: error instanceof Error ? error.message : String(error) },
        })}\n`,
      );
    });
});
