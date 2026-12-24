import type { AgentClient } from "@agent/client";

export const REPLAY_PAGE_CHARS = 65_536;
export const MAX_REPLAY_PAGES = 64;

/**
 * Loads an ended session's output, newest part first when the log is too large to render.
 * Pages follow `nextCursor` because a page can end early to keep a character whole.
 */
export async function loadTerminalTranscript(
  agentClient: Pick<AgentClient, "readTerminalSessionOutput">,
  sessionId: string,
): Promise<{ data: string; skippedOlder: boolean }> {
  const read = (afterCursor: number) =>
    agentClient.readTerminalSessionOutput({ afterCursor, maxChars: REPLAY_PAGE_CHARS, sessionId });
  let chunk = await read(0);
  let cursor = Math.max(0, (chunk.byteLength ?? 0) - REPLAY_PAGE_CHARS * MAX_REPLAY_PAGES);
  const skippedOlder = cursor > 0;
  if (skippedOlder) chunk = await read(cursor);
  let data = "";
  for (let page = 0; page <= MAX_REPLAY_PAGES; page += 1) {
    data += chunk.data;
    if (!chunk.truncated || chunk.nextCursor <= cursor) break;
    cursor = chunk.nextCursor;
    chunk = await read(cursor);
  }
  return { data, skippedOlder };
}
