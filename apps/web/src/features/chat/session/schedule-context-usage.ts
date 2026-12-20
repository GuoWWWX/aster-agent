/** Give the first message paint priority; switching/closing cancels the queued read. */
export function scheduleConversationRead(refresh: () => void): () => void {
  let cancelled = false;
  if (typeof window.requestIdleCallback !== "function") {
    queueMicrotask(() => { if (!cancelled) refresh(); });
    return () => { cancelled = true; };
  }
  let idle: number | undefined;
  const frame = window.requestAnimationFrame(() => {
    idle = window.requestIdleCallback(() => { if (!cancelled) refresh(); }, { timeout: 1_000 });
  });
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}

// Tool and request lifecycle events often describe a single change to the
// prompt. Sample at a bounded rate instead of recompiling it for every event.
export function createProgressUsageRefresh(refresh: () => void, isScrolling: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelRead: (() => void) | undefined;
  let deadline = Infinity;
  function schedule(waitForTool = false) {
    // Wait for short tools to finish. A result may bring the read forward,
    // but further activity must never push it back indefinitely.
    const delay = waitForTool ? 1_500 : isScrolling() ? 800 : 250;
    const due = performance.now() + delay;
    if (cancelRead || due >= deadline) return;
    clearTimeout(timer);
    deadline = due;
    timer = setTimeout(() => {
      timer = undefined;
      cancelRead = scheduleConversationRead(() => {
        deadline = Infinity;
        cancelRead = undefined;
        refresh();
      });
    }, delay);
  }
  function cancel() {
    deadline = Infinity;
    clearTimeout(timer);
    timer = undefined;
    cancelRead?.();
    cancelRead = undefined;
  }
  return { schedule, cancel };
}
