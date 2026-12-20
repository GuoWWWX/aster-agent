import { createContext, startTransition, useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import type { ConversationRunEvent } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { ModelWorkingIndicator, type ModelWorkPhase } from "@/shared/ui/model-working-indicator.js";

type WorkState = { phase: ModelWorkPhase; tools: Readonly<Record<string, ModelWorkPhase>> };
type WorkStates = Readonly<Record<string, WorkState>>;
function createWorkStore(client: AgentClient) {
  let states: WorkStates = {};
  const listeners = new Map<string, Set<() => void>>();
  return {
    phase: (id: string) => states[id]?.phase,
    subscribe(id: string, notify: () => void) {
      const bucket = listeners.get(id) ?? new Set();
      listeners.set(id, bucket);
      bucket.add(notify);
      return () => {
        bucket.delete(notify);
        if (bucket.size === 0) listeners.delete(id);
      };
    },
    connect() {
      return client.onConversationRunEvent(event => {
        if (!("runId" in event)) return;
        const before = states[event.runId]?.phase;
        states = updateConversationWorkState(states, event);
        if (before === states[event.runId]?.phase) return;
        // A background status change must not restart a pending conversation render.
        startTransition(() => listeners.get(event.runId)?.forEach(notify => notify()));
      }, [], true);
    },
  };
}

const WorkContext = createContext<ReturnType<typeof createWorkStore> | null>(null);

export function toolWorkPhase(name: string): ModelWorkPhase {
  if (name.startsWith("wait_for_") || name === "request_user_input") return "waiting";
  if (["web_search", "search_text", "find_files", "read_file", "read_external_file", "read_attachment", "list_directory", "get_project_info"].includes(name)) return "searching";
  return "executing";
}

/** A transient view of Runtime events, never a replacement for the Run lifecycle. */
export function updateConversationWorkState(states: WorkStates, event: ConversationRunEvent): WorkStates {
  if (!("runId" in event)) return states;
  const current = states[event.runId];
  if (event.type === "run.finished") {
    if (current === undefined) return states;
    const next = { ...states }; delete next[event.runId]; return next;
  }
  let phase: ModelWorkPhase;
  let tools = current?.tools ?? {};
  switch (event.type) {
    case "run.started":
    case "model.request_started": phase = "thinking"; break;
    case "assistant.reasoning_delta": phase = "thinking"; break;
    case "assistant.delta": phase = "writing"; break;
    case "model.retry_updated":
      if (event.retry.status === "failed") {
        if (current === undefined) return states;
        const next = { ...states };
        delete next[event.runId];
        return next;
      }
      phase = event.retry.status === "retrying" ? "waiting" : "thinking";
      break;

    case "tool.activity": {
      if (event.activity === "completed") {
        if (!(event.tool.id in tools)) return states;
        const remaining = { ...tools }; delete remaining[event.tool.id]; tools = remaining;
        phase = Object.values(tools).at(-1) ?? "thinking";
      } else {
        phase = event.activity === "approval_requested" ? "waiting" : toolWorkPhase(event.tool.name);
        if (tools[event.tool.id] === phase && current?.phase === phase) return states;
        tools = { ...tools, [event.tool.id]: phase };
      }
      break;
    }
    case "tool.approval_requested":
    case "tool.started":
      phase = event.type === "tool.approval_requested" ? "waiting" : toolWorkPhase(event.tool.name);
      if (tools[event.tool.id] === phase && current?.phase === phase) return states;
      tools = { ...tools, [event.tool.id]: phase };
      break;
    case "tool.completed": {
      if (!(event.tool.id in tools)) return states;
      const remaining = { ...tools }; delete remaining[event.tool.id]; tools = remaining;
      phase = Object.values(tools).at(-1) ?? "thinking";
      break;
    }
    default: return states;
  }
  if (current?.phase === phase && current.tools === tools) return states;
  return { ...states, [event.runId]: { phase, tools } };
}

export function ConversationWorkProvider({ agentClient, children }: { agentClient: AgentClient; children: ReactNode }) {
  const store = useMemo(() => createWorkStore(agentClient), [agentClient]);
  useEffect(() => store.connect(), [store]);
  return <WorkContext.Provider value={store}>{children}</WorkContext.Provider>;
}

const workPhaseLabels: Record<ModelWorkPhase, string> = {
  thinking: "正在思考", searching: "正在查阅", executing: "正在执行", writing: "正在输出", waiting: "正在等待", done: "处理完成",
};

export function ConversationWorkIndicator({ runId, fallback = "thinking", showLabel = false, ...props }: Omit<ComponentProps<typeof ModelWorkingIndicator>, "phase"> & {
  runId: string | null;
  fallback?: ModelWorkPhase;
  showLabel?: boolean;
}) {
  const store = useContext(WorkContext);
  const [work, setWork] = useState(() => ({
    store, runId, phase: runId === null ? undefined : store?.phase(runId),
  }));
  useEffect(() => {
    if (!store || runId === null) return;
    const update = () => {
      const phase = store.phase(runId);
      setWork(current => current.runId === runId && current.store === store && current.phase === phase
        ? current : { store, runId, phase });
    };
    const unsubscribe = store.subscribe(runId, update);
    update();
    return unsubscribe;
  }, [store, runId]);
  const phase = (work.store === store && work.runId === runId
    ? work.phase : runId === null ? undefined : store?.phase(runId)) ?? fallback;
  const indicator = <ModelWorkingIndicator {...props} phase={phase} />;
  return showLabel ? <span className="inline-flex items-center gap-[5px]">
    {indicator}<span aria-live="polite" className="text-[length:var(--app-font-size-body)]">{workPhaseLabels[phase]}</span>
  </span> : indicator;
}
