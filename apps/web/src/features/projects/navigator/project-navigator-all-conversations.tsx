import { CollapsibleSection } from "@agent/ui";
import { MessagesSquare, SquarePen } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import type { ProjectSession } from "../sessions/project-session-model.js";
import { NavigatorGroupHeader } from "./navigator-group-header.js";
import { ProjectNavigatorConversationRow } from "./project-navigator-conversation-row.js";
import type { ConversationRowSharedProps } from "./project-navigator-section.js";

export const ALL_CONVERSATIONS_INITIAL_COUNT = 15;
export const ALL_CONVERSATIONS_PAGE_SIZE = 15;
export const ALL_CONVERSATIONS_SCROLL_THRESHOLD_PX = 48;
export const ALL_CONVERSATIONS_LOAD_COOLDOWN_MS = 180;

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

  const totalCount = sessions.length;
  const effectiveVisibleCount = Math.min(totalCount, visibleCount);
  const hasMore = effectiveVisibleCount < totalCount;
  const lastLoadAtRef = useRef(-Infinity);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!expanded || !hasMore || container === null) return undefined;

    let lastScrollTop = container.scrollTop;
    const maybeLoadNextBatch = (): void => {
      const remaining = container.scrollHeight - (container.scrollTop + container.clientHeight);
      if (remaining > ALL_CONVERSATIONS_SCROLL_THRESHOLD_PX) return;
      const now = Date.now();
      if (now - lastLoadAtRef.current < ALL_CONVERSATIONS_LOAD_COOLDOWN_MS) return;
      lastLoadAtRef.current = now;
      setVisibleCount((current) => Math.min(totalCount, current + ALL_CONVERSATIONS_PAGE_SIZE));
    };

    const handleScroll = (): void => {
      const nextScrollTop = container.scrollTop;
      if (nextScrollTop <= lastScrollTop) {
        lastScrollTop = nextScrollTop;
        return;
      }
      lastScrollTop = nextScrollTop;
      maybeLoadNextBatch();
    };

    const handleWheel = (event: WheelEvent): void => {
      if (event.deltaY <= 0) return;
      maybeLoadNextBatch();
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    container.addEventListener("wheel", handleWheel, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
      container.removeEventListener("wheel", handleWheel);
    };
  }, [expanded, hasMore, scrollContainerRef, totalCount]);

  if (totalCount === 0 && rowProps.normalizedQuery.length > 0) return null;

  const visibleSessions = sessions.slice(0, effectiveVisibleCount);
  const groupIds = visibleSessions.map((candidate) => candidate.id);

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
        expanded={expanded}
        icon={<MessagesSquare aria-hidden="true" size={16} strokeWidth={1.7} />}
        label="所有对话"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded && totalCount > 0}>
        <div className="project-navigator__sessions">
          {visibleSessions.map((session) => (
            <ProjectNavigatorConversationRow
              {...rowProps}
              duplicateActive={
                session.id === rowProps.activeSessionId
                && primaryVisibleSessionIds.has(session.id)
              }
              groupIds={groupIds}
              groupKey="session:all"
              key={session.id}
              session={session}
              sideSessions={rowProps.sideConversationsByParent.get(session.id)}
            />
          ))}
          {hasMore ? (
            <button
              className="project-navigator__load-more"
              type="button"
              onClick={() => {
                lastLoadAtRef.current = Date.now();
                setVisibleCount((current) =>
                  Math.min(totalCount, current + ALL_CONVERSATIONS_PAGE_SIZE));
              }}
            >
              <span>继续向下滚动加载更多</span>
              <span className="tabular-nums">{`${visibleSessions.length} / ${totalCount}`}</span>
            </button>
          ) : null}
        </div>
      </CollapsibleSection>
    </section>
  );
}
