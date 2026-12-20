/** Coalesces event invalidations into one fetch, then at most one trailing fetch. */
export function createTeamRefreshQueue(load: () => Promise<void>, delayMs = 80) {
  let active: Promise<void> | null = null;
  let queued: ReturnType<typeof Promise.withResolvers<void>> | null = null;
  let timer: number | undefined;
  let disposed = false;

  function flush(): void {
    if (disposed || active !== null || queued === null) return;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    const next = queued;
    queued = null;
    active = Promise.resolve().then(load).then(next.resolve, next.reject).finally(() => {
      active = null;
      if (!disposed && queued !== null) flush();
    });
  }

  function request(immediate = false): Promise<void> {
    if (disposed) return Promise.resolve();
    const pending = queued ??= Promise.withResolvers<void>();
    if (immediate) flush();
    else if (active === null && timer === undefined) timer = window.setTimeout(flush, delayMs);
    return pending.promise;
  }

  function dispose(): void {
    disposed = true;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    queued?.resolve();
    queued = null;
  }

  return { request, dispose };
}
