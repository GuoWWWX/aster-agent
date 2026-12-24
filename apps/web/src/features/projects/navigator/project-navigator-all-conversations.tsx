import { CollapsibleSection } from "@agent/ui";
import { MessagesSquare, SquarePen } from "lucide-react";
import {
  memo,
  startTransition,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import type { ProjectSession } from "../sessions/project-session-model.js";
import { NavigatorGroupHeader } from "./navigator-group-header.js";
import { ProjectNavigatorConversationRow as ConversationRow, rowSelection } from "./project-navigator-conversation-row.js";
import type { ConversationRowSharedProps } from "./project-navigator-section.js";

export const ALL_CONVERSATIONS_INITIAL_COUNT = 15;
export const ALL_CONVERSATIONS_PAGE_SIZE = 15;
const SCROLL_BATCH_SIZE = 4;
const BLOCK_SIZE = 8;
// All conversations are ordered chronologically. useNavigatorDrag excludes
// this group from reordering, so no ordered ID array is needed for drops.
const NO_REORDER_IDS: readonly string[] = [];

// Preserve the measured height of distant blocks, including expanded children.
// Keep selected, located and interacting rows available to the navigator.
const ConversationBlock = memo(function ConversationBlock({
  start, end, sessions, primaryVisibleSessionIds, scrollContainerRef, sideConversationsByParent, dnd, ...rowProps
}: ConversationRowSharedProps & {
  start: number;
  end: number;
  sessions: readonly ProjectSession[];
  primaryVisibleSessionIds: ReadonlySet<string>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
}): ReactElement {
  const blockRef = useRef<HTMLDivElement>(null);
  const [spacer, setSpacer] = useState<number | null>(null);
  // Keep recently visible blocks further than the preload boundary. The
  // viewport can move a full screen when a project opens above this list.
  const margin = spacer === null ? "1920px 0px" : "640px 0px";
  useEffect(() => {
    const block = blockRef.current;
    const root = scrollContainerRef.current;
    if (end - start < BLOCK_SIZE || !root || !block || typeof IntersectionObserver === "undefined") return;
    let disposed = false;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (disposed || !entry || !block.isConnected) return;
      const height = entry.boundingClientRect.height;
      if (entry.isIntersecting) {
        if (spacer !== null) startTransition(() => setSpacer(null));
      } else if (spacer === null && height > 0 && !block.contains(document.activeElement)) {
        startTransition(() => setSpacer(height));
      }
    }, { root, rootMargin: margin });
    observer.observe(block);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [end, margin, scrollContainerRef, spacer, start]);

  const rows = sessions.slice(start, end);
  const located = rowProps.locateRequest?.kind === "session" ? rowProps.locateRequest.id : null;
  const dragged = dnd.dragItem?.kind === "session" ? dnd.dragItem.id : null;
  const menu = rowProps.contextMenu?.target;
  const isPinned = (row: ProjectSession): boolean => row.id === rowProps.activeSessionId
    || row.id === rowProps.activeSideSessionId || row.id === located || row.id === dragged
    || (menu?.kind === "session" && menu.session.id === row.id);
  const hidden = spacer !== null && rows.length === BLOCK_SIZE && !rows.some((row) =>
    isPinned(row) || sideConversationsByParent.get(row.id)?.some(isPinned));

  return (
    <div ref={blockRef} className="grid min-w-0 gap-px" style={hidden ? { height: spacer } : undefined}>
      {hidden ? null : rows.map((session) => {
        const children = sideConversationsByParent.get(session.id);
        return (
          <ConversationRow
            {...rowProps}
            activeSessionId={rowSelection(rowProps.activeSessionId, session, children)}
            activeSideSessionId={rowSelection(rowProps.activeSideSessionId, session, children)}
            getSessionDragProps={dnd.getSessionDragProps}
            duplicateActive={session.id === rowProps.activeSessionId && primaryVisibleSessionIds.has(session.id)}
            groupIds={NO_REORDER_IDS}
            groupKey="session:all"
            key={session.id}
            session={session}
            sideSessions={children}
          />
        );
      })}
    </div>
  );
});

/** Renders every active conversation chronologically with scroll-triggered progressive loading. */
export function ProjectNavigatorAllConversationsSection({
  expanded,
  hasSeparatedHeader,
  isCreatingSession,
  primaryVisibleSessionIds,
  scrollContainerRef,
  sessions,
  onCreateTemporarySession,
  onToggleGroup,
  ...rowProps
}: ConversationRowSharedProps & {
  expanded: boolean;
  hasSeparatedHeader: boolean;
  isCreatingSession: boolean;
  primaryVisibleSessionIds: ReadonlySet<string>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  sessions: readonly ProjectSession[];
  onCreateTemporarySession: () => void;
  onToggleGroup: () => void;
}): ReactElement | null {
  const [visibleCount, setVisibleCount] = useState(ALL_CONVERSATIONS_INITIAL_COUNT);
  const currentResetKey = `${expanded}:${rowProps.normalizedQuery}`;
  const [resetKey, setResetKey] = useState(currentResetKey);
  if (resetKey !== currentResetKey) {
    setResetKey(currentResetKey);
    setVisibleCount(ALL_CONVERSATIONS_INITIAL_COUNT);
  }

  const locatedIndex = rowProps.locateRequest?.kind === "session"
    ? sessions.findIndex((candidate) => candidate.id === rowProps.locateRequest?.id)
    : -1;
  const currentLocateKey = rowProps.locateRequest?.kind === "session"
    ? `${rowProps.locateRequest.requestId}:${rowProps.locateRequest.id}`
    : null;
  const [prevLocateKey, setPrevLocateKey] = useState<string | null>(null);
  if (currentLocateKey !== prevLocateKey) {
    setPrevLocateKey(currentLocateKey);
    if (locatedIndex >= visibleCount) {
      setVisibleCount(Math.min(sessions.length, locatedIndex + 1));
    }
  }

  const moreRef = useRef<HTMLButtonElement>(null);
  const totalCount = sessions.length;
  const effectiveVisibleCount = Math.min(totalCount, visibleCount);
  const hasMore = effectiveVisibleCount < totalCount;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!expanded || !hasMore || container === null) return undefined;

    const more = moreRef.current;
    if (more && typeof IntersectionObserver !== "undefined" && typeof ResizeObserver !== "undefined") {
      // Observe the moving end of the list after browser layout. Reading
      // scrollHeight in a frame callback can force a pending chat layout.
      let boundary: IntersectionObserver | undefined;
      let disposed = false;
      const size = new ResizeObserver(([entry]) => {
        if (disposed || !entry) return;
        boundary?.disconnect();
        const margin = Math.ceil(entry.contentRect.height);
        if (margin <= 0) return;
        boundary = new IntersectionObserver((entries, current) => {
          if (disposed || current !== boundary || !entries.at(-1)?.isIntersecting) return;
          current.disconnect();
          startTransition(() => {
            setVisibleCount((count) => Math.min(totalCount, count + SCROLL_BATCH_SIZE));
          });
        }, { root: container, rootMargin: `0px 0px ${margin}px` });
        boundary.observe(more);
      });
      size.observe(container);
      return () => {
        disposed = true;
        boundary?.disconnect();
        size.disconnect();
      };
    }

    // Fallback for hosts without layout observers.
    let frame: number | null = null;
    const check = (): void => {
      frame = null;
      const height = container.clientHeight;
      if (height === 0 || container.scrollHeight - container.scrollTop > height * 2) return;
      setVisibleCount((count) => Math.min(totalCount, count + SCROLL_BATCH_SIZE));
    };
    const schedule = (): void => {
      if (frame === null) frame = window.requestAnimationFrame(check);
    };

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(container);
    const content = container.querySelector(".project-navigator__body-content");
    if (content !== null) observer?.observe(content);
    container.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      container.removeEventListener("scroll", schedule);
      observer?.disconnect();
    };
  }, [effectiveVisibleCount, expanded, hasMore, scrollContainerRef, totalCount]);

  if (totalCount === 0 && rowProps.normalizedQuery.length > 0) return null;

  const blockCount = Math.ceil(effectiveVisibleCount / BLOCK_SIZE);

  return (
    <section
      aria-label="所有对话"
      className={`project-navigator__all-conversations${
        hasSeparatedHeader ? " project-navigator__all-conversations--separated" : ""
      }`}
    >
      <NavigatorGroupHeader
        action={{
          disabled: isCreatingSession,
          icon: <SquarePen aria-hidden="true" size={15} />,
          label: isCreatingSession ? "正在创建对话" : "新建对话",
          onClick: onCreateTemporarySession,
        }}
        dropProps={rowProps.dnd.getAllConversationsHeaderDropProps()}
        expanded={expanded}
        icon={<MessagesSquare aria-hidden="true" size={16} strokeWidth={1.7} />}
        label="所有对话"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded && totalCount > 0}>
        <div className="project-navigator__sessions">
          {Array.from({ length: blockCount }, (_, index) => (
            <ConversationBlock
              {...rowProps}
              key={index}
              start={index * BLOCK_SIZE}
              end={Math.min((index + 1) * BLOCK_SIZE, effectiveVisibleCount)}
              primaryVisibleSessionIds={primaryVisibleSessionIds}
              scrollContainerRef={scrollContainerRef}
              sessions={sessions}
            />
          ))}
          {hasMore ? (
            <button
              ref={moreRef}
              className="project-navigator__load-more"
              type="button"
              onClick={() => {
                setVisibleCount((current) =>
                  Math.min(totalCount, current + ALL_CONVERSATIONS_PAGE_SIZE));
              }}
            >
              <span>继续向下滚动加载更多</span>
              <span className="tabular-nums">{`${effectiveVisibleCount} / ${totalCount}`}</span>
            </button>
          ) : null}
        </div>
      </CollapsibleSection>
    </section>
  );
}
