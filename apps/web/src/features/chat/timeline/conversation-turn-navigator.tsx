import type { ConversationMessageItem, ConversationTimelineItem } from "@agent/protocol";
import { shallow } from "zustand/vanilla/shallow";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type RefObject } from "react";

import { TooltipAnchor } from "@agent/ui";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";

import { scheduleViewportWork } from "@/shared/ui/use-viewport-activation.js";
import { TURN_MARKER_GAP_PX, useConversationTurnRailWindow } from "./use-conversation-turn-rail-window.js";

const QUESTION_SUMMARY_CHARACTERS = 58;
const ANSWER_SUMMARY_CHARACTERS = 110;
const TURN_RAIL_AUTO_SCROLL_EDGE_PX = 24;
const NAVIGATOR_MIN_SURFACE_WIDTH_PX = 824;
const TURN_MARKER_WIDTHS_PX = [32, 24, 16] as const;

export type ConversationTurnPreview = {
  answer: string;
  id: string;
  question: string;
};

function plainConversationText(content: string): string {
  return content
    .replace(/<thinking>[\s\S]*?<\/thinking>/giu, " ")
    .replace(/```[\s\S]*?```/gu, " 代码片段 ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/<[^>]+>/gu, " ")
    .replace(/[*_~`>#]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function shortenConversationText(content: string, maxCharacters: number): string {
  const characters = Array.from(plainConversationText(content));
  return characters.length <= maxCharacters
    ? characters.join("")
    : `${characters.slice(0, maxCharacters).join("")}…`;
}

function userQuestionSummary(message: ConversationMessageItem): string {
  const content = shortenConversationText(message.content, QUESTION_SUMMARY_CHARACTERS);
  if (content.length > 0) return content;
  if (message.attachments.length === 1) return `发送了附件：${message.attachments[0]?.name ?? "文件"}`;
  if (message.attachments.length > 1) return `发送了 ${message.attachments.length} 个附件`;
  return "空白提问";
}

type TurnPreviewIndex = {
  answersByRunId: ReadonlyMap<string, ConversationMessageItem>;
  ids: readonly string[];
  indexById: ReadonlyMap<string, number>;
  questions: readonly ConversationMessageItem[];
};

function indexConversationTurns(timeline: readonly ConversationTimelineItem[]): TurnPreviewIndex {
  const answersByRunId = new Map<string, ConversationMessageItem>();
  const ids: string[] = [];
  const indexById = new Map<string, number>();
  const questions: ConversationMessageItem[] = [];
  for (const item of timeline) {
    if (item.kind !== "message") continue;
    if (item.role === "user") {
      indexById.set(item.id, questions.length);
      questions.push(item);
      ids.push(item.id);
    } else if (item.role === "assistant" && item.runId !== null && /\S/u.test(item.content)) {
      answersByRunId.set(item.runId, item);
    }
  }
  return { answersByRunId, ids, indexById, questions };
}

function answerSummary(index: TurnPreviewIndex, item: ConversationMessageItem): string {
  const answer = item.runId === null ? undefined : index.answersByRunId.get(item.runId);
  return answer === undefined ? "暂无模型输出" : shortenConversationText(answer.content, ANSWER_SUMMARY_CHARACTERS);
}

export function createConversationTurnPreviews(timeline: readonly ConversationTimelineItem[]): ConversationTurnPreview[] {
  const index = indexConversationTurns(timeline);
  return index.questions.map(item => ({
    answer: answerSummary(index, item), id: item.id, question: userQuestionSummary(item),
  }));
}

export function findConversationTurnAnchor(root: HTMLElement, id: string): HTMLElement | null {
  const wrapper = Array.from(
    root.querySelectorAll<HTMLElement>("[data-conversation-timeline-item]"),
  ).find((candidate) => candidate.dataset.conversationTimelineItem === id);
  if (wrapper === undefined) return null;
  return wrapper.firstElementChild instanceof HTMLElement ? wrapper.firstElementChild : wrapper;
}

/** Scroll only the message viewport, never its clipped workbench ancestors. */
export function scrollConversationTurnIntoView(
  root: HTMLElement,
  anchor: HTMLElement,
  behavior: ScrollBehavior,
): void {
  const rootRect = root.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  root.scrollTo({
    top: root.scrollTop + anchorRect.top - rootRect.top - root.clientTop
      + (anchorRect.height - root.clientHeight) / 2,
    behavior,
  });
}

function timelineAnchors(
  root: HTMLElement,
  turnIds: ReadonlySet<string>,
): Map<string, HTMLElement> {
  const anchors = new Map<string, HTMLElement>();
  for (const wrapper of root.querySelectorAll<HTMLElement>(
    "[data-conversation-timeline-item]",
  )) {
    const id = wrapper.dataset.conversationTimelineItem;
    if (id === undefined || !turnIds.has(id)) continue;
    anchors.set(
      id,
      wrapper.firstElementChild instanceof HTMLElement ? wrapper.firstElementChild : wrapper,
    );
  }
  return anchors;
}

export function visibleConversationTurnIds(
  root: HTMLElement,
  turnIds: ReadonlySet<string>,
): Set<string> {
  const rootRect = root.getBoundingClientRect();
  const visibleIds = new Set<string>();
  for (const [id, anchor] of timelineAnchors(root, turnIds)) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom >= rootRect.top && rect.top <= rootRect.bottom) {
      visibleIds.add(id);
    }
  }
  return visibleIds;
}

export function conversationTurnOffsetPixels(index: number, turnCount: number): number {
  return (index - (turnCount - 1) / 2) * TURN_MARKER_GAP_PX;
}

export function conversationTurnMarkerWidthPixels(
  index: number,
  hoveredIndex: number | null,
): number {
  if (hoveredIndex === null) return 8;
  return TURN_MARKER_WIDTHS_PX[Math.abs(index - hoveredIndex)] ?? 8;
}

export function conversationTurnIndexAtRailPosition({
  clientY,
  railClientHeight,
  railScrollTop,
  railTop,
  turnCount,
}: {
  clientY: number;
  railClientHeight: number;
  railScrollTop: number;
  railTop: number;
  turnCount: number;
}): number | null {
  if (turnCount <= 0) return null;
  const contentHeight = Math.max(railClientHeight, turnCount * TURN_MARKER_GAP_PX);
  const firstMarkerY = contentHeight / 2 + conversationTurnOffsetPixels(0, turnCount);
  const index = Math.round(
    (clientY - railTop + railScrollTop - firstMarkerY) / TURN_MARKER_GAP_PX,
  );
  return Math.max(0, Math.min(index, turnCount - 1));
}

export function conversationTurnDragMarkerTopPixels({
  clientY,
  railClientHeight,
  railScrollTop,
  railTop,
  turnCount,
}: {
  clientY: number;
  railClientHeight: number;
  railScrollTop: number;
  railTop: number;
  turnCount: number;
}): number {
  if (turnCount <= 0) return 0;
  const contentHeight = Math.max(railClientHeight, turnCount * TURN_MARKER_GAP_PX);
  const firstMarkerTop = contentHeight / 2 + conversationTurnOffsetPixels(0, turnCount);
  const lastMarkerTop = contentHeight / 2
    + conversationTurnOffsetPixels(turnCount - 1, turnCount);
  const pointerTop = railScrollTop
    + Math.max(0, Math.min(clientY - railTop, railClientHeight));
  return Math.max(firstMarkerTop, Math.min(pointerTop, lastMarkerTop));
}

export function conversationTurnRailScrollTopForPointer({
  clientY,
  railClientHeight,
  railScrollHeight,
  railScrollTop,
  railTop,
}: {
  clientY: number;
  railClientHeight: number;
  railScrollHeight: number;
  railScrollTop: number;
  railTop: number;
}): number {
  const maxScrollTop = Math.max(0, railScrollHeight - railClientHeight);
  if (maxScrollTop === 0) return 0;
  const localY = clientY - railTop;
  const edgeSize = Math.min(TURN_RAIL_AUTO_SCROLL_EDGE_PX, railClientHeight / 2);
  const scrollDelta = localY < edgeSize
    ? localY - edgeSize
    : localY > railClientHeight - edgeSize
      ? localY - (railClientHeight - edgeSize)
      : 0;
  return Math.max(0, Math.min(railScrollTop + scrollDelta, maxScrollTop));
}

export function isConversationTurnNavigatorNarrow(width: number): boolean {
  return width > 0 && width < NAVIGATOR_MIN_SURFACE_WIDTH_PX;
}

export const ConversationTurnNavigator = memo(function ConversationTurnNavigator({
  bottomOffsetPx,
  containerRef,
  hidden,
  onNavigateHidden,
  onNavigateStart,
  timeline,
}: {
  bottomOffsetPx: number;
  containerRef: RefObject<HTMLDivElement | null>;
  hidden: boolean;
  onNavigateHidden?: (itemId: string) => void;
  onNavigateStart: () => void;
  timeline: readonly ConversationTimelineItem[];
}): ReactElement | null {
  const turnIndex = useMemo(() => indexConversationTurns(hidden ? [] : timeline), [hidden, timeline]);
  const turns = turnIndex.questions;
  const turnIds = useMemo(() => new Set(turnIndex.ids), [turnIndex.ids]);
  const turnIdsKey = useMemo(() => turnIndex.ids.join("\0"), [turnIndex.ids]);
  const turnIndexRef = useRef(turnIndex.indexById);
  const turnIdsRef = useRef(turnIds);
  useLayoutEffect(() => {
    turnIndexRef.current = turnIndex.indexById;
    turnIdsRef.current = turnIds;
  }, [turnIds, turnIndex.indexById]);
  const railRef = useRef<HTMLElement | null>(null);
  const dragFrameRef = useRef<number | null>(null);
  const dragAnchorsRef = useRef<ReadonlyMap<string, HTMLElement> | null>(null);
  const dragPointerRef = useRef<{ moved: boolean; pointerId: number; startY: number } | null>(null);
  const lastDraggedIndexRef = useRef<number | null>(null);
  const pendingDragClientYRef = useRef<number | null>(null);
  const pointerStartedNavigationRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const [visibleTurnIds, setVisibleTurnIds] = useState<ReadonlySet<string>>(new Set());
  const [hiddenByWidth, setHiddenByWidth] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [dragMarker, setDragMarker] = useState<{ index: number; topPx: number } | null>(null);

  const railWindow = useConversationTurnRailWindow(railRef, turnIndex.ids, turnIndex.indexById,
    !hidden && !hiddenByWidth && turns.length > 0);
  const { syncWindow } = railWindow;
  const previews = useMemo(() => railWindow.renderedIndexes.map(index => ({
    index, turn: turns[index]!, question: userQuestionSummary(turns[index]!),
  })), [railWindow.renderedIndexes, turns]);
  // Do not strip Markdown from all the assistant replies just to draw markers.
  const hoveredAnswer = useMemo(() => {
    const item = hoveredIndex === null ? undefined : turns[hoveredIndex];
    return item ? answerSummary(turnIndex, item) : null;
  }, [hoveredIndex, turnIndex, turns]);

  useEffect(() => {
    if (hidden || turnIdsKey.length === 0) return undefined;
    const root = containerRef.current;
    if (root === null) return undefined;
    let frameId: number | null = null;
    let pendingAfterResize = false;
    const updateNavigator = (): void => {
      frameId = null;
      if (isWorkbenchPanelResizing()) {
        pendingAfterResize = true;
        return;
      }
      pendingAfterResize = false;
      const currentTurnIds = turnIdsRef.current;
      setHiddenByWidth(isConversationTurnNavigatorNarrow(root.clientWidth));
      const nextVisibleTurnIds = visibleConversationTurnIds(root, currentTurnIds);
      setVisibleTurnIds((current) =>
        stringSetsEqual(current, nextVisibleTurnIds) ? current : nextVisibleTurnIds
      );
      const visibleIndexes = [...nextVisibleTurnIds].flatMap(id => {
        const index = turnIndexRef.current.get(id);
        return index === undefined ? [] : [index];
      });
      const rail = railRef.current;
      if (
        dragPointerRef.current === null
        && rail !== null
        && !rail.contains(document.activeElement)
        && visibleIndexes.length > 0
        && rail.scrollHeight > rail.clientHeight
      ) {
        const firstIndex = visibleIndexes[0] ?? 0;
        const lastIndex = visibleIndexes.at(-1) ?? firstIndex;
        const centerIndex = (firstIndex + lastIndex) / 2;
        const centeredScrollTop = (centerIndex + 0.5) * TURN_MARKER_GAP_PX
          - rail.clientHeight / 2;
        rail.scrollTop = Math.max(
          0,
          Math.min(centeredScrollTop, rail.scrollHeight - rail.clientHeight),
        );
        syncWindow();
      }
    };
    const scheduleUpdate = (): void => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(updateNavigator);
    };
    scheduleUpdate();
    root.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(scheduleUpdate);
    resizeObserver?.observe(root);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingAfterResize) return;
      pendingAfterResize = false;
      scheduleUpdate();
    });
    return () => {
      root.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      resizeObserver?.disconnect();
      unsubscribeResizeEnd();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current);
    };
  }, [containerRef, hidden, syncWindow, turnIdsKey]);

  const navigateToRailPosition = (clientY: number, commitHiddenTurn = false): void => {
    const rail = railRef.current;
    const root = containerRef.current;
    if (rail === null || root === null) return;
    const railRect = rail.getBoundingClientRect();
    const previousRailScrollTop = rail.scrollTop;
    const nextRailScrollTop = conversationTurnRailScrollTopForPointer({
      clientY,
      railClientHeight: rail.clientHeight,
      railScrollHeight: rail.scrollHeight,
      railScrollTop: rail.scrollTop,
      railTop: railRect.top,
    });
    rail.scrollTop = nextRailScrollTop;
    syncWindow();
    const index = conversationTurnIndexAtRailPosition({
      clientY,
      railClientHeight: rail.clientHeight,
      railScrollTop: rail.scrollTop,
      railTop: railRect.top,
      turnCount: turns.length,
    });
    if (index === null) return;
    setDragMarker({
      index,
      topPx: conversationTurnDragMarkerTopPixels({
        clientY,
        railClientHeight: rail.clientHeight,
        railScrollTop: rail.scrollTop,
        railTop: railRect.top,
        turnCount: turns.length,
      }),
    });
    setHoveredIndex(index);
    if (
      dragPointerRef.current !== null
      && nextRailScrollTop !== previousRailScrollTop
    ) {
      scheduleDragNavigation(clientY);
    }
    const sameIndex = lastDraggedIndexRef.current === index;
    if (sameIndex && !commitHiddenTurn) return;
    lastDraggedIndexRef.current = index;
    const turn = turns[index];
    const anchor = turn === undefined
      ? null
      : dragAnchorsRef.current?.get(turn.id) ?? findConversationTurnAnchor(root, turn.id);
    if (anchor !== null) {
      if (!sameIndex) scrollConversationTurnIntoView(root, anchor, "auto");
    } else if (commitHiddenTurn && turn !== undefined) onNavigateHidden?.(turn.id);
  };

  const scheduleDragNavigation = (clientY: number): void => {
    pendingDragClientYRef.current = clientY;
    if (dragFrameRef.current !== null) return;
    dragFrameRef.current = window.requestAnimationFrame(() => {
      dragFrameRef.current = null;
      const pendingClientY = pendingDragClientYRef.current;
      pendingDragClientYRef.current = null;
      if (pendingClientY !== null) navigateToRailPosition(pendingClientY);
    });
  };

  const finishDrag = (clientY: number | null): void => {
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    pendingDragClientYRef.current = null;
    const moved = dragPointerRef.current?.moved ?? false;
    dragPointerRef.current = null;
    railWindow.setDragId(null);
    if (clientY !== null) navigateToRailPosition(clientY, moved);
    suppressNextClickRef.current = moved;
    dragAnchorsRef.current = null;
    lastDraggedIndexRef.current = null;
    setDragMarker(null);
    setHoveredIndex(null);
  };

  if (hidden || hiddenByWidth || turns.length === 0) return null;
  return (
    <nav
      ref={railRef}
      aria-label="对话轮次导航"
      className="conversation-turn-navigator pointer-events-auto absolute left-2 z-[6] w-10 -translate-y-1/2 overflow-y-auto overscroll-contain"
      style={{
        height: "min(56%, 28rem)",
        top: `calc((100% - ${bottomOffsetPx}px) / 2)`,
        touchAction: "none",
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) railWindow.setFocusId(null);
      }}
      onScroll={syncWindow}
      onWheel={(event) => {
        const rail = event.currentTarget;
        if (rail.scrollHeight <= rail.clientHeight) return;
        event.preventDefault();
        event.stopPropagation();
        rail.scrollTop += event.deltaY;
        syncWindow();
      }}
    >
      <div
        className="relative min-h-full w-full"
        style={{ height: `max(100%, ${turns.length * TURN_MARKER_GAP_PX}px)` }}
      >
        {previews.map(({ index, turn, question }) => {
          const active = dragMarker === null
            ? visibleTurnIds.has(turn.id)
            : dragMarker.index === index;
          const offset = conversationTurnOffsetPixels(index, turns.length);
          return (
            <TooltipAnchor
              key={turn.id}
              contentClassName="!w-fit !max-w-96 overflow-hidden !px-2.5 !py-2 !text-[length:var(--app-font-size-control)] !leading-[1.4]"
              interactive
              open={hoveredIndex === index}
              onOpenChange={(value) => {
                if (value) setHoveredIndex(index);
                else if (dragPointerRef.current === null) setHoveredIndex(null);
              }}
              side="right"
              content={hoveredIndex !== index ? null : (
                <span className="grid min-w-0 max-w-[22rem] gap-1 overflow-hidden text-left">
                  <strong className="block min-w-0 truncate whitespace-nowrap font-semibold">
                    {question}
                  </strong>
                  <span className="line-clamp-3 min-w-0 max-w-full overflow-hidden break-words font-normal opacity-75 [overflow-wrap:anywhere]">
                    {hoveredAnswer}
                  </span>
                </span>
              )}
            >
              <button
                aria-current={active ? "true" : undefined}
                aria-label={`跳到提问：${question}`}
                className="group absolute left-0 flex h-[10px] w-10 -translate-y-1/2 cursor-ns-resize items-center border-0 bg-transparent p-0 focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                style={{
                  top: dragMarker?.index === index
                    ? `${dragMarker.topPx}px`
                    : `calc(50% + ${offset}px)`,
                }}
                type="button"
                data-conversation-turn-index={index}
                tabIndex={railWindow.tabIndex === index ? 0 : -1}
                onFocus={() => { railWindow.setFocusId(turn.id); setHoveredIndex(index); }}
                onKeyDown={(event) => railWindow.moveFocus(event, index)}
                onMouseEnter={() => setHoveredIndex(index)}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  railWindow.setDragId(turn.id);
                  dragPointerRef.current = {
                    moved: false,
                    pointerId: event.pointerId,
                    startY: event.clientY,
                  };
                  const root = containerRef.current;
                  dragAnchorsRef.current = root === null ? null : timelineAnchors(root, turnIds);
                  lastDraggedIndexRef.current = null;
                  suppressNextClickRef.current = false;
                  pointerStartedNavigationRef.current = true;
                  if (typeof event.currentTarget.setPointerCapture === "function") {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }
                  onNavigateStart();
                  scheduleDragNavigation(event.clientY);
                }}
                onPointerMove={(event) => {
                  const dragPointer = dragPointerRef.current;
                  if (dragPointer === null || dragPointer.pointerId !== event.pointerId) return;
                  event.preventDefault();
                  if (Math.abs(event.clientY - dragPointer.startY) >= 3) dragPointer.moved = true;
                  scheduleDragNavigation(event.clientY);
                }}
                onPointerUp={(event) => {
                  const dragPointer = dragPointerRef.current;
                  if (dragPointer === null || dragPointer.pointerId !== event.pointerId) return;
                  if (typeof event.currentTarget.releasePointerCapture === "function") {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  finishDrag(event.clientY);
                }}
                onPointerCancel={() => {
                  finishDrag(null);
                  pointerStartedNavigationRef.current = false;
                }}
                onClick={(event) => {
                  const navigationAlreadyStarted = pointerStartedNavigationRef.current;
                  pointerStartedNavigationRef.current = false;
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    event.preventDefault();
                    return;
                  }
                  const root = containerRef.current;
                  const anchor = root === null ? null : findConversationTurnAnchor(root, turn.id);
                  if (root === null) return;
                  if (!navigationAlreadyStarted) onNavigateStart();
                  // Buttons keep normal click/Enter/Space activation even
                  // when their question is outside the mounted History.
                  if (anchor === null) onNavigateHidden?.(turn.id);
                  else scrollConversationTurnIntoView(root, anchor, "smooth");
                }}
              >
                <span
                  aria-hidden="true"
                  data-hover-distance={hoveredIndex === null
                    ? undefined
                    : Math.abs(index - hoveredIndex)}
                  className={active
                    ? "h-0.5 bg-[var(--app-foreground)] transition-[width,background-color] duration-150"
                    : "h-0.5 bg-[var(--app-border)] transition-[width,background-color] duration-150 group-hover:bg-[var(--app-muted-foreground)]"}
                  style={{ width: conversationTurnMarkerWidthPixels(index, hoveredIndex) }}
                />
              </button>
            </TooltipAnchor>
          );
        })}
      </div>
    </nav>
  );
}, ({ timeline: previous, ...left }, { timeline: next, ...right }) => {
  // The rail indexes user questions and assistant replies only. A tool
  // changing status must not rebuild every marker and tooltip.
  if (!shallow(left, right)) return false;
  if (previous === next) return true;
  let index = 0;
  for (const item of next) {
    if (item.kind !== "message") continue;
    while (index < previous.length && previous[index]?.kind !== "message") index++;
    if (previous[index++] !== item) return false;
  }
  for (; index < previous.length; index++) if (previous[index]?.kind === "message") return false;
  return true;
});

function stringSetsEqual(current: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  if (current.size !== next.size) return false;
  for (const id of next) {
    if (!current.has(id)) return false;
  }
  return true;
}

/** Keep mounting the navigation controls out of the first message commit. */
export function DeferredConversationTurnNavigator(
  props: ComponentProps<typeof ConversationTurnNavigator>,
): ReactElement | null {
  const [ready, setReady] = useState(false);
  const hasTimeline = !props.hidden && props.timeline.length > 0;
  useEffect(() => {
    if (ready || !hasTimeline) return;
    return scheduleViewportWork(() => setReady(true));
  }, [hasTimeline, ready]);
  return ready ? <ConversationTurnNavigator {...props} /> : null;
}
