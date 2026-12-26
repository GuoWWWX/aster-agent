import type { ComputerResponse } from "./computer-control-port.js";

const IDLE_MS = 8_000;
const FIRST_FRAME_WAIT_MS = 350;

type Subscription = {
  signal: AbortSignal;
  windowId: string;
  permitted: () => boolean;
  read: (previousFrame: string) => Promise<ComputerResponse>;
  fps: 1 | 2 | 4;
};
type Feed = Subscription & {
  timer?: ReturnType<typeof setTimeout>;
  expiry?: ReturnType<typeof setTimeout>;
  latest?: Record<string, unknown>;
  consumed: boolean;
  first: Promise<void>;
  ready: () => void;
  abort: () => void;
  deadline: number;
};

/** One bounded local feed. No frame queue, timeline event, or provider request per tick. */
export class LiveWindowFrames {
  private feed: Feed | null = null;
  private reading = false;

  public watch(input: Subscription): void {
    this.stop();
    if (input.signal.aborted) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const feed: Feed = { ...input, consumed: false, first: promise, ready: resolve,
      abort: () => this.stop(input.signal), deadline: Date.now() + IDLE_MS };
    this.feed = feed;
    if (!this.allowed(feed)) return;
    input.signal.addEventListener("abort", feed.abort, { once: true });
    feed.expiry = setTimeout(feed.abort, IDLE_MS);
    // Give the application a paint after an input. Never block the input command.
    this.schedule(feed, 80);
  }

  public stop(signal?: AbortSignal): void {
    const feed = this.feed;
    if (!feed || (signal && feed.signal !== signal)) return;
    this.feed = null;
    clearTimeout(feed.timer);
    clearTimeout(feed.expiry);
    feed.signal.removeEventListener("abort", feed.abort);
    feed.ready();
    delete feed.latest;
  }

  public async take(signal: AbortSignal, consume = true): Promise<{ windowId: string; value: Record<string, unknown> } | null> {
    const feed = this.feed;
    if (!feed || feed.signal !== signal || signal.aborted) return null;
    if (!feed.latest) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([feed.first, new Promise<void>(resolve => { timer = setTimeout(resolve, FIRST_FRAME_WAIT_MS); })]);
      } finally { clearTimeout(timer); }
    }
    if (this.feed !== feed || !feed.latest || (consume && feed.consumed) || !this.allowed(feed)) return null;
    if (consume) feed.consumed = true;
    return { windowId: feed.windowId, value: feed.latest };
  }

  private allowed(feed: Feed): boolean {
    if (feed !== this.feed) return false;
    try {
      if (!feed.signal.aborted && Date.now() < feed.deadline && feed.permitted()) return true;
    } catch { /* Fail closed if the permission store is unavailable. */ }
    this.stop(feed.signal);
    return false;
  }

  private schedule(feed: Feed, ms: number): void {
    feed.timer = setTimeout(() => { void this.sample(feed); }, ms);
  }

  private async sample(feed: Feed): Promise<void> {
    if (!this.allowed(feed)) return;
    if (this.reading) { this.schedule(feed, 80); return; }
    this.reading = true;
    try {
      const response = await feed.read(typeof feed.latest?.frameId === "string" ? feed.latest.frameId : "");
      if (!this.allowed(feed)) return;
      if (!response.ok) { this.stop(feed.signal); return; }
      if (!feed.latest || response.value.unchanged !== true) {
        if (typeof response.value.data !== "string") { this.stop(feed.signal); return; }
        if (feed.latest?.data !== response.value.data || feed.latest.x !== response.value.x
          || feed.latest.y !== response.value.y || feed.latest.state !== response.value.state) {
          feed.latest = response.value;
          feed.consumed = false;
        }
      }
      feed.ready();
      this.schedule(feed, 1000 / feed.fps);
    } catch {
      if (this.feed === feed) this.stop(feed.signal);
    } finally { this.reading = false; }
  }
}
