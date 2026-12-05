import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { TeamWorkItemView } from "@agent/protocol";
import type { AgentClient } from "../../runtime/agent-client.js";
import type { WorkItemFilter } from "./team-work-item-inbox.js";
import type { TeamWorkItemPrototype } from "./team-runtime-prototype.js";
import type { NewTeamWorkItemDraft } from "./team-workspace-dialogs.js";
import {
  workItemTitleFromRequirement,
  type TeamWorkspaceView,
} from "./team-workspace-model.js";

/** Owns team work item creation, editing, deletion, publishing, and acceptance mutations. */
export function useTeamWorkspaceActions({
  activeTeamIdRef,
  agentClient,
  draft,
  editingItemId,
  selectedRuntimeWorkItem,
  selectedTeamId,
  selectedWorkItem,
  loadExecution,
  loadWorkItems,
  setDraft,
  setEditingBoardWorkItemId,
  setEditingItemId,
  setError,
  setFilter,
  setProjectFilter,
  setRuntimeItems,
  setSelectedWorkItemId,
  setView,
}: {
  activeTeamIdRef: MutableRefObject<string | null>;
  agentClient: AgentClient;
  draft: string;
  editingItemId: string | null;
  selectedRuntimeWorkItem: TeamWorkItemView | null;
  selectedTeamId: string | undefined;
  selectedWorkItem: TeamWorkItemPrototype | null;
  loadExecution: () => Promise<void>;
  loadWorkItems: () => Promise<void>;
  setDraft: (value: string) => void;
  setEditingBoardWorkItemId: Dispatch<SetStateAction<string | null>>;
  setEditingItemId: (value: string | null) => void;
  setError: (value: string | null) => void;
  setFilter: (value: WorkItemFilter) => void;
  setProjectFilter: (value: string) => void;
  setRuntimeItems: Dispatch<SetStateAction<TeamWorkItemView[]>>;
  setSelectedWorkItemId: Dispatch<SetStateAction<string>>;
  setView: (value: TeamWorkspaceView) => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [publishingWorkItemId, setPublishingWorkItemId] = useState<string | null>(null);
  const [isManagingWorkItem, setIsManagingWorkItem] = useState(false);
  const workItemMutationRequestIdRef = useRef(0);

  useEffect(() => {
    workItemMutationRequestIdRef.current += 1;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setIsSubmitting(false);
      setPublishingWorkItemId(null);
      setIsManagingWorkItem(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedTeamId]);

  const createWorkItem = async (next: NewTeamWorkItemDraft): Promise<void> => {
    const teamId = selectedTeamId;
    if (teamId === undefined || isSubmitting) return;
    const mutationRequestId = ++workItemMutationRequestIdRef.current;
    setIsSubmitting(true);
    try {
      const created = await agentClient.submitTeamWorkItem({
        ...next,
        executionScope: "project",
        permissionMode: "full_access",
        teamId,
      });
      if (
        mutationRequestId !== workItemMutationRequestIdRef.current
        || activeTeamIdRef.current !== teamId
      ) return;
      setProjectFilter(created.projectId ?? "none");
      setFilter("all");
      setSelectedWorkItemId(created.id);
      setView("runtime");
      setError(null);
      await loadWorkItems();
    } catch (reason) {
      if (
        mutationRequestId !== workItemMutationRequestIdRef.current
        || activeTeamIdRef.current !== teamId
      ) return;
      setError(reason instanceof Error ? reason.message : "团队任务创建失败。");
      throw reason;
    } finally {
      if (
        mutationRequestId === workItemMutationRequestIdRef.current
        && activeTeamIdRef.current === teamId
      ) setIsSubmitting(false);
    }
  };

  const submitWorkItem = async (): Promise<void> => {
    const requirement = draft.trim();
    if (requirement.length === 0 || isSubmitting) return;
    const teamId = selectedTeamId ?? null;
    const mutationRequestId = ++workItemMutationRequestIdRef.current;
    const canApplyMutation = (): boolean => (
      mutationRequestId === workItemMutationRequestIdRef.current
      && activeTeamIdRef.current === teamId
    );
    setIsSubmitting(true);
    try {
      if (editingItemId !== null) {
        const updated = await agentClient.updateTeamWorkItem({
          requirement,
          title: workItemTitleFromRequirement(requirement),
          workItemId: editingItemId,
        });
        if (!canApplyMutation()) return;
        setSelectedWorkItemId(updated.id);
        setEditingItemId(null);
        setDraft("");
        setError(null);
        await loadWorkItems();
        return;
      }
      return;
    } catch (reason) {
      if (!canApplyMutation()) return;
      setError(reason instanceof Error ? reason.message : "需求投递失败。");
    } finally {
      if (canApplyMutation()) setIsSubmitting(false);
    }
  };

  const requestRework = async (request: string): Promise<boolean> => {
    const workItemId = selectedWorkItem?.id;
    if (workItemId === undefined) return false;
    try {
      await agentClient.requestTeamWorkItemRework({ feedback: request, workItemId });
      setFilter("processing");
      await loadWorkItems();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "返工请求提交失败。");
      return false;
    }
  };

  const updateBoardWorkItem = async (input: {
    requirement: string;
    title: string;
    workItemId: string;
  }): Promise<void> => {
    if (isManagingWorkItem) return;
    setIsManagingWorkItem(true);
    try {
      const updated = await agentClient.updateTeamWorkItem(input);
      setRuntimeItems((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelectedWorkItemId(updated.id);
      setError(null);
      await loadWorkItems();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "任务修改失败。");
      throw reason;
    } finally {
      setIsManagingWorkItem(false);
    }
  };

  const deleteBoardWorkItem = async (workItemId: string): Promise<void> => {
    if (isManagingWorkItem) return;
    setIsManagingWorkItem(true);
    try {
      await agentClient.deleteTeamWorkItem({ workItemId });
      setRuntimeItems((current) => current.filter((item) => item.id !== workItemId));
      setSelectedWorkItemId((current) => current === workItemId ? "" : current);
      setEditingBoardWorkItemId((current) => current === workItemId ? null : current);
      setError(null);
      await loadWorkItems();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "任务删除失败。");
      throw reason;
    } finally {
      setIsManagingWorkItem(false);
    }
  };

  const publishWorkItem = async (): Promise<void> => {
    const workItemId = selectedRuntimeWorkItem?.id;
    if (workItemId === undefined || publishingWorkItemId !== null) return;
    setPublishingWorkItemId(workItemId);
    try {
      const updated = await agentClient.publishTeamWorkItem({ workItemId });
      setRuntimeItems((current) => current.map((item) => item.id === updated.id ? updated : item));
      setError(null);
      await loadWorkItems();
      await loadExecution();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "任务发布失败。");
    } finally {
      setPublishingWorkItemId((current) => current === workItemId ? null : current);
    }
  };

  const acceptWorkItem = async (acceptedCriteria: readonly string[]): Promise<void> => {
    const workItemId = selectedWorkItem?.id;
    if (workItemId === undefined) return;
    try {
      await agentClient.acceptTeamWorkItem({ acceptedCriteria: [...acceptedCriteria], workItemId });
      setFilter("completed");
      await loadWorkItems();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "验收操作失败。");
    }
  };

  return {
    isManagingWorkItem,
    isSubmitting,
    publishingWorkItemId,
    acceptWorkItem,
    createWorkItem,
    deleteBoardWorkItem,
    publishWorkItem,
    requestRework,
    submitWorkItem,
    updateBoardWorkItem,
  };
}
