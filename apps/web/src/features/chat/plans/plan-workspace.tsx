import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentClient } from "@agent/client";
import { parsePlanLink, parsePlanPath, planLink, type ConversationPlan } from "@agent/protocol";
import { Play } from "lucide-react";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { AgentMarkdownWorkspaceScope, type AgentMarkdownWorkspaceContextValue } from "../../../components/markdown/markdown-workspace.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { planHasChanges, planSaved, planTabPath } from "../../workspace/sidebar/plan-file.js";
import "./plan-workspace.css";

type Reference = NonNullable<ReturnType<typeof parsePlanLink>>;
type Context = {
  busy: boolean;
  client: AgentClient;
  owner: string;
  view: (ref: Reference, target?: WorkspaceFileRevealTarget) => void;
  execute: (plan: ConversationPlan) => Promise<void>;
};
const Plans = createContext<Context | null>(null);
const message = (e: unknown) => e instanceof Error ? e.message : "计划操作失败";

export function ConversationPlanCard({ reference }: { reference: Reference }) {
  const context = useContext(Plans);
  const [doc, setDoc] = useState<ConversationPlan | null>(null);
  const [error, setError] = useState("");
  const { planId, revision } = reference;
  const { client, owner, busy } = context ?? {};
  const historical = !!doc && revision < (doc.deliveredRevision ?? doc.revision);
  useEffect(() => {
    if (!client || !owner || historical) return;
    let disposed = false;
    const update = (value: ConversationPlan) => {
      if (!disposed && value.conversationId === owner && value.planId === planId) {
        setDoc(current => current && current.revision > value.revision ? current : value);
        setError("");
      }
    };
    const onSaved = (event: Event) => update((event as CustomEvent<ConversationPlan>).detail);
    window.addEventListener(planSaved, onSaved);
    if (!busy) void client.conversationPlan({ action: "read", conversationId: owner, planId })
      .then(update, err => { if (!disposed) setError(message(err)); });
    return () => { disposed = true; window.removeEventListener(planSaved, onSaved); };
  }, [client, owner, planId, busy, historical]);
  if (!context) return <span>{reference.title}</span>;
  const item = historical || !doc ? reference : doc;
  const fileName = item.title.replace(/\.md$/iu, "") + ".md";
  const status = historical ? "历史版本" : doc?.status === "completed" ? "已执行"
    : doc?.total ? `${busy ? "执行中" : "进度"} ${doc.completed}/${doc.total}` : "待审阅";
  return <div className="w-full" data-plan-delivery={item.revision}>
    <div className="plan-card flex w-full items-center gap-3 rounded-[12px] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-xs transition-colors hover:bg-[var(--app-panel-subtle)]">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left"
        aria-label={`打开计划文档：${fileName}`} onClick={() => context.view(item)}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[var(--app-border)] bg-[var(--app-panel-subtle)]">
          <FileTypeIcon path={fileName} size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[length:var(--app-font-size-body)] font-medium">{fileName}</span>
          <span className="block truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">v{item.revision} · {status}</span>
        </span>
      </button>
      {!historical && doc && doc.status !== "completed" && <button className="plan-primary mr-3 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 text-[length:var(--app-font-size-control)] font-medium hover:bg-[var(--app-hover)]"
        type="button" disabled={busy} onClick={() => { void context.execute(doc).catch(e => setError(message(e))); }}>
        <Play size={16}/>{doc.total && doc.status !== "draft" ? "继续执行" : "执行计划"}</button>}
    </div>
    {error && <div role="alert" className="text-[var(--app-destructive)]">{error}</div>}
  </div>;
}

type Props = AgentMarkdownWorkspaceContextValue & {
  conversationId: string; agentClient: AgentClient; children: ReactNode;
  busy: boolean; send: (content: string) => Promise<void>;
};
export function PlanWorkspace({ busy, send, children, onOpenFile, ...scope }: Props) {
  const { conversationId: owner, agentClient: client } = scope;
  const sending = useRef(false);
  const view = useCallback((ref: Reference, target?: WorkspaceFileRevealTarget) => {
    onOpenFile?.(planTabPath(owner, ref.planId, ref.revision, ref.title), target);
  }, [onOpenFile, owner]);
  const openFile = useCallback((path: string, target?: WorkspaceFileRevealTarget) => {
    const ref = parsePlanPath(path);
    if (ref) {
      void client.conversationPlan({ action: "read", conversationId: owner, ...ref }).then(
        doc => view(doc, target), () => view({ ...ref, title: "计划" }, target));
    } else if (!path.startsWith("@aster-plans/")) {
      if (target === undefined) onOpenFile?.(path);
      else onOpenFile?.(path, target);
    }
  }, [client, onOpenFile, owner, view]);
  const execute = async (plan: ConversationPlan) => {
    if (busy || sending.current) return;
    sending.current = true;
    try {
      if (planHasChanges(plan)) throw new Error("计划有未保存的修改，请先在侧栏保存。");
      const latest = await client.conversationPlan({ action: "read", conversationId: owner, planId: plan.planId });
      if (latest.revision !== plan.revision || latest.status === "completed") {
        window.dispatchEvent(new CustomEvent(planSaved, { detail: latest }));
        throw new Error("计划已更新，请查看最新版本。");
      }
      await send("执行计划 " + planLink(latest));
    } finally { sending.current = false; }
  };
  return <Plans.Provider value={{ busy, client, owner, view, execute }}>
    <AgentMarkdownWorkspaceScope {...scope} onOpenFile={onOpenFile ? openFile : undefined}>{children}</AgentMarkdownWorkspaceScope>
  </Plans.Provider>;
}
