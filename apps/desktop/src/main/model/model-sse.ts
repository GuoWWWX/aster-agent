/** Observe or normalize provider SSE without buffering an entire response. */
export function mapModelSseLines(response: Response, mapLine: (line: string) => string): Response {
  if (response.body === null || !response.ok) return response;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  const emitLines = (controller: TransformStreamDefaultController<Uint8Array>, flush: boolean): void => {
    if (flush) pending += decoder.decode();
    const lines = pending.split("\n");
    pending = flush ? "" : lines.pop() ?? "";
    if (lines.length > 0) controller.enqueue(encoder.encode(lines.map(mapLine).join("\n") + (flush ? "" : "\n")));
  };
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      emitLines(controller, false);
    },
    flush(controller) {
      emitLines(controller, true);
    },
  }));
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(body, { headers, status: response.status, statusText: response.statusText });
}
