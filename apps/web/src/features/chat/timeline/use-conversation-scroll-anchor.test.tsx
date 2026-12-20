// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useConversationScrollAnchor } from "./use-conversation-scroll-anchor.js";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  delete document.body.dataset.resizingPanel;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("pins to bottom on send and stays sticky across layout growth while disengaging on upward scroll", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let api!: ReturnType<typeof useConversationScrollAnchor>;
  const stickRef = { current: false };
  const afterSeqRef = { current: null as number | null };
  const revealReqRef = { current: 0 };

  function Harness() {
    const messagesRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    api = useConversationScrollAnchor({
      active: true,
      composerOverlayRef: overlayRef,
      hasUnreadResult: false,
      isLoadingTimeline: false,
      loadNewerTimeline: vi.fn().mockResolvedValue(undefined),
      loadOlderTimeline: vi.fn().mockResolvedValue(undefined),
      loadTimeline: vi.fn().mockResolvedValue(undefined),
      locateTimelineItem: null,
      messagesRef,
      modelActivity: null,
      onViewed: undefined,
      operationError: null,
      pendingMessages: [],
      revealTimelineSearchResult: vi.fn().mockResolvedValue(undefined),
      sessionId: "conv-scroll",
      shouldStickToBottomRef: stickRef,
      taskList: null,
      timeline: [],
      timelineAfterSequenceRef: afterSeqRef,
      timelineRevealRequestRef: revealReqRef,
    });
    return (
      <>
        <div ref={messagesRef} data-testid="messages" />
        <div ref={overlayRef} />
      </>
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Harness />);
  });

  const messages = container.querySelector<HTMLDivElement>('[data-testid="messages"]')!;
  let currentScrollHeight = 1_000;
  let currentScrollTop = 0;
  Object.defineProperties(messages, {
    clientHeight: { configurable: true, get: () => 500 },
    scrollHeight: { configurable: true, get: () => currentScrollHeight },
    scrollTop: {
      configurable: true,
      get: () => currentScrollTop,
      set: (value: number) => {
        currentScrollTop = Math.min(value, Math.max(0, currentScrollHeight - 500));
      },
    },
  });

  // 1. User was scrolled away from bottom; sending message pins back to bottom immediately.
  currentScrollTop = 100;
  stickRef.current = false;
  act(() => {
    api.pinToBottom();
  });
  expect(stickRef.current).toBe(true);
  expect(currentScrollTop).toBe(500);
  expect(api.isScrolledAwayFromBottom).toBe(false);

  // 2. Content grows while stuck at previous bottom (scrollTop stays 500, height becomes 1240)
  //    -> layout growth guard keeps sticking and snaps scrollTop to 740.
  currentScrollHeight = 1_240;
  act(() => {
    api.handleMessagesScroll();
  });
  expect(stickRef.current).toBe(true);
  expect(currentScrollTop).toBe(740);

  // Small trackpad deltas must win before the next stream resize can force a bottom snap.
  act(() => { messages.dispatchEvent(new WheelEvent("wheel", { deltaY: -4, bubbles: true })); });
  expect(stickRef.current).toBe(false);
  currentScrollTop -= 4;
  act(() => api.handleMessagesScroll());
  expect(stickRef.current).toBe(false);
  expect(currentScrollTop).toBe(736);
  currentScrollTop = 740;
  act(() => api.handleMessagesScroll());
  expect(stickRef.current).toBe(true);
  // 3. Explicit upward scroll by user disengages sticky bottom.
  currentScrollTop = 200;
  act(() => {
    api.handleMessagesScroll();
  });
  expect(stickRef.current).toBe(false);
  expect(api.isScrolledAwayFromBottom).toBe(true);
});

it("updates clearance height and immediately advances scroll when composer overlay grows dynamically", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let api!: ReturnType<typeof useConversationScrollAnchor>;
  const stickRef = { current: true };
  const afterSeqRef = { current: null as number | null };
  const revealReqRef = { current: 0 };

  let overlayHeight = 136;
  let currentScrollHeight = 1_000;
  let currentScrollTop = 500;

  function Harness() {
    const messagesRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    api = useConversationScrollAnchor({
      active: true,
      composerOverlayRef: overlayRef,
      hasUnreadResult: false,
      isLoadingTimeline: false,
      loadNewerTimeline: vi.fn().mockResolvedValue(undefined),
      loadOlderTimeline: vi.fn().mockResolvedValue(undefined),
      loadTimeline: vi.fn().mockResolvedValue(undefined),
      locateTimelineItem: null,
      messagesRef,
      modelActivity: null,
      onViewed: undefined,
      operationError: null,
      pendingMessages: [],
      revealTimelineSearchResult: vi.fn().mockResolvedValue(undefined),
      sessionId: "conv-voice-overlay",
      shouldStickToBottomRef: stickRef,
      taskList: null,
      timeline: [],
      timelineAfterSequenceRef: afterSeqRef,
      timelineRevealRequestRef: revealReqRef,
    });
    return (
      <>
        <div
          ref={(node) => {
            messagesRef.current = node;
            if (node === null) return;
            Object.defineProperties(node, {
              clientHeight: { configurable: true, get: () => 500 },
              scrollHeight: { configurable: true, get: () => currentScrollHeight },
              scrollTop: {
                configurable: true,
                get: () => currentScrollTop,
                set: (value: number) => {
                  currentScrollTop = Math.min(value, Math.max(0, currentScrollHeight - 500));
                },
              },
            });
          }}
          data-testid="messages"
        />
        <div
          ref={(node) => {
            overlayRef.current = node;
            if (node === null) return;
            Object.defineProperty(node, "offsetHeight", {
              configurable: true,
              get: () => overlayHeight,
            });
          }}
          data-testid="overlay"
        />
      </>
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Harness />);
  });
  expect(api.composerOverlayHeight).toBe(136);
  expect(currentScrollTop).toBe(500);

  document.body.dataset.resizingPanel = "true";
  const overlay = container.querySelector<HTMLDivElement>('[data-testid="overlay"]')!;
  overlayHeight = 224;
  currentScrollHeight = 1_088;
  await act(async () => {
    const voiceBar = document.createElement("div");
    voiceBar.className = "voice-session-bar";
    overlay.prepend(voiceBar);
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(api.composerOverlayHeight).toBe(224);
  expect(currentScrollTop).toBe(588);
  expect(api.isScrolledAwayFromBottom).toBe(false);
});

it("re-measures composer overlay height when conversation becomes active", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let api!: ReturnType<typeof useConversationScrollAnchor>;
  const stickRef = { current: true };
  const afterSeqRef = { current: null as number | null };
  const revealReqRef = { current: 0 };
  let overlayHeight = 0;

  function Harness({ active }: { active: boolean }) {
    const messagesRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    api = useConversationScrollAnchor({
      active,
      composerOverlayRef: overlayRef,
      hasUnreadResult: false,
      isLoadingTimeline: false,
      loadNewerTimeline: vi.fn().mockResolvedValue(undefined),
      loadOlderTimeline: vi.fn().mockResolvedValue(undefined),
      loadTimeline: vi.fn().mockResolvedValue(undefined),
      locateTimelineItem: null,
      messagesRef,
      modelActivity: null,
      onViewed: undefined,
      operationError: null,
      pendingMessages: [],
      revealTimelineSearchResult: vi.fn().mockResolvedValue(undefined),
      sessionId: "conv-active-measure",
      shouldStickToBottomRef: stickRef,
      taskList: null,
      timeline: [],
      timelineAfterSequenceRef: afterSeqRef,
      timelineRevealRequestRef: revealReqRef,
    });
    return (
      <>
        <div ref={messagesRef} data-testid="messages" />
        <div
          ref={(node) => {
            overlayRef.current = node;
            if (node === null) return;
            Object.defineProperty(node, "offsetHeight", {
              configurable: true,
              get: () => overlayHeight,
            });
          }}
          data-testid="overlay"
        />
      </>
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Harness active={false} />);
  });
  expect(api.composerOverlayHeight).toBe(120);

  overlayHeight = 230;
  act(() => {
    root?.render(<Harness active={true} />);
  });
  expect(api.composerOverlayHeight).toBe(230);
});

it("observes children inside display:contents wrappers so streaming growth auto-scrolls to bottom", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const observers: TestResizeObserver[] = [];
  class TestResizeObserver implements ResizeObserver {
    public targets = new Set<Element>();
    public constructor(public callback: ResizeObserverCallback) {
      observers.push(this);
    }
    public observe(target: Element): void {
      this.targets.add(target);
    }
    public unobserve(target: Element): void {
      this.targets.delete(target);
    }
    public disconnect(): void {
      this.targets.clear();
    }
    public resize(target: Element): void {
      this.callback([{
        target,
        contentRect: new DOMRect(0, 0, 200, 120),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      }], this);
    }
  }
  vi.stubGlobal("ResizeObserver", TestResizeObserver);

  let api!: ReturnType<typeof useConversationScrollAnchor>;
  const stickRef = { current: true };
  const afterSeqRef = { current: null as number | null };
  const revealReqRef = { current: 0 };
  let currentScrollHeight = 1_000;
  let currentScrollTop = 500;

  function Harness() {
    const messagesRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    api = useConversationScrollAnchor({
      active: true,
      composerOverlayRef: overlayRef,
      hasUnreadResult: false,
      isLoadingTimeline: false,
      loadNewerTimeline: vi.fn().mockResolvedValue(undefined),
      loadOlderTimeline: vi.fn().mockResolvedValue(undefined),
      loadTimeline: vi.fn().mockResolvedValue(undefined),
      locateTimelineItem: null,
      messagesRef,
      modelActivity: null,
      onViewed: undefined,
      operationError: null,
      pendingMessages: [],
      revealTimelineSearchResult: vi.fn().mockResolvedValue(undefined),
      sessionId: "conv-contents-observer",
      shouldStickToBottomRef: stickRef,
      taskList: null,
      timeline: [],
      timelineAfterSequenceRef: afterSeqRef,
      timelineRevealRequestRef: revealReqRef,
    });
    return (
      <>
        <div
          ref={(node) => {
            messagesRef.current = node;
            if (node === null) return;
            Object.defineProperties(node, {
              clientHeight: { configurable: true, get: () => 500 },
              scrollHeight: { configurable: true, get: () => currentScrollHeight },
              scrollTop: {
                configurable: true,
                get: () => currentScrollTop,
                set: (value: number) => {
                  currentScrollTop = Math.min(value, Math.max(0, currentScrollHeight - 500));
                },
              },
            });
          }}
          data-testid="messages"
        >
          <div className="contents">
            <div data-testid="voice-reply" />
          </div>
        </div>
        <div ref={overlayRef} />
      </>
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Harness />);
  });

  const wrapper = container.querySelector('[data-testid="messages"] > .contents')!;
  const reply = container.querySelector('[data-testid="voice-reply"]')!;
  const messagesObserver = observers.find((candidate) => candidate.targets.has(reply));
  expect(messagesObserver).toBeDefined();
  expect(messagesObserver?.targets.has(wrapper)).toBe(false);

  currentScrollHeight = 1_180;
  act(() => {
    messagesObserver?.resize(reply);
  });
  expect(currentScrollTop).toBe(680);
  expect(stickRef.current).toBe(true);
  expect(api.isScrolledAwayFromBottom).toBe(false);
});
