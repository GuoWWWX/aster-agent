import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type MouseEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import type {
  ProjectEntry,
  ProjectSummary,
  SkillConfiguration,
  TeamChatMember,
  TeamInstanceView,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { findInlineQuoteRanges, type ComposerQuoteItem } from "../../../components/selection/text-selection-actions.js";
import type { ComposerInputHandle } from "./composer-input-handle.js";
import { findComposerReferenceRanges, type ComposerReferenceRange } from "./composer-reference-ranges.js";
import {
  MAX_SELECTED_CONVERSATION_MENTIONS,
  MAX_SELECTED_PROJECT_FILE_MENTIONS,
  SLASH_COMMANDS,
  findMentionQuery,
  findSlashQuery,
  parseProjectMentionQuery,
  type ConversationMention,
  type MentionOption,
  type MentionQuery,
  type ProjectFileMention,
  type SlashOption,
  type TeamMention,
} from "./conversation-mentions.js";

export function useConversationMentions({
  agentClient,
  composerRef,
  composerValue,
  draftQuotes,
  groupChat,
  project,
  relatedSessions,
  selectedAgent,
  session,
  setComposerValue,
  setDraftQuotes,
  teamInstances,
  teamManaged,
}: {
  agentClient: AgentClient;
  composerRef: RefObject<ComposerInputHandle | null>;
  composerValue: string;
  draftQuotes: readonly ComposerQuoteItem[];
  groupChat: { instanceId: string } | null;
  project: ProjectSummary | null;
  relatedSessions: readonly ProjectSession[];
  selectedAgent: AgentProfile | undefined;
  session: ProjectSession;
  setComposerValue: (value: string) => void;
  setDraftQuotes: Dispatch<SetStateAction<ComposerQuoteItem[]>>;
  teamInstances: readonly TeamInstanceView[];
  teamManaged: boolean;
}) {
  const groupInstanceId = groupChat?.instanceId;
  const [availableConversationMentions, setAvailableConversationMentions] =
    useState<ConversationMention[]>([]);
  const [selectedConversationMentions, setSelectedConversationMentions] =
    useState<ConversationMention[]>([]);
  const [selectedTeamMentions, setSelectedTeamMentions] = useState<TeamMention[]>([]);
  const [selectedProjectFileMentions, setSelectedProjectFileMentions] =
    useState<ProjectFileMention[]>([]);
  const [mentionQuery, setMentionQuery] = useState<MentionQuery | null>(null);
  const isGroupMentionOpen = groupChat !== null && mentionQuery !== null;
  const [groupMentionRoster, setGroupMentionRoster] =
    useState<{ instanceId: string; members: TeamChatMember[] } | null>(null);
  const [mentionSelectionIndex, setMentionSelectionIndex] = useState(0);
  const [projectMentionListing, setProjectMentionListing] = useState<{
    directoryPath: string;
    entries: ProjectEntry[];
    workspaceId: string;
  } | null>(null);
  const [slashQuery, setSlashQuery] = useState<MentionQuery | null>(null);
  const [slashSkills, setSlashSkills] = useState<SkillConfiguration[]>([]);

  const slashMenuOpen = slashQuery !== null;
  useEffect(() => {
    if (!slashMenuOpen) return;
    let cancelled = false;
    void agentClient.getIntegrationConfiguration().then((configuration) => {
      if (!cancelled) setSlashSkills(configuration.skills);
    }).catch(() => {
      if (!cancelled) setSlashSkills([]);
    });
    return () => {
      cancelled = true;
    };
  }, [agentClient, session.id, slashMenuOpen]);

  const referenceWorkspaceId = project?.id
    ?? (session.workspaceRootPath === null ? null : session.id);
  const activeProjectFileMentions = useMemo(
    () => selectedProjectFileMentions.filter(
      (mention) => mention.workspaceId === referenceWorkspaceId,
    ),
    [referenceWorkspaceId, selectedProjectFileMentions],
  );
  const projectMentionLocation = useMemo(
    () => mentionQuery === null
      ? null
      : parseProjectMentionQuery(mentionQuery.query),
    [mentionQuery],
  );

  useEffect(() => {
    let disposed = false;
    if (groupInstanceId !== undefined) {
      void agentClient.getTeamChatMembers({ teamInstanceId: groupInstanceId }).then(members => {
        if (!disposed) setGroupMentionRoster({ instanceId: groupInstanceId, members });
      }).catch(() => {
        if (!disposed) setGroupMentionRoster({ instanceId: groupInstanceId, members: [] });
      });
      return () => { disposed = true; };
    }
    void agentClient.listConversationHierarchy()
      .then((conversations) => {
        if (disposed) return;
        startTransition(() => {
          setAvailableConversationMentions(
            conversations
              .filter((conversation) =>
                conversation.id !== session.id
                && !conversation.isArchived
                && conversation.teamId === null
              )
              .map(({ id, projectId, teamId, threadKind, title }) => ({
                id,
                projectId,
                teamId,
                threadKind,
                title,
              })),
          );
        });
      })
      .catch(() => {
        if (!disposed) setAvailableConversationMentions([]);
      });
    return () => {
      disposed = true;
    };
  }, [agentClient, session.id, groupInstanceId, isGroupMentionOpen]);

  useEffect(() => {
    const directoryPath = projectMentionLocation?.directoryPath;
    if (referenceWorkspaceId === null || directoryPath === undefined) return;
    let disposed = false;
    void agentClient.listProjectEntries({
      directoryPath,
      projectId: referenceWorkspaceId,
    }).then((listing) => {
      if (disposed) return;
      setProjectMentionListing({
        directoryPath: listing.directoryPath,
        entries: listing.entries,
        workspaceId: referenceWorkspaceId,
      });
    }).catch(() => {
      if (disposed) return;
      setProjectMentionListing({
        directoryPath,
        entries: [],
        workspaceId: referenceWorkspaceId,
      });
    });
    return () => {
      disposed = true;
    };
  }, [agentClient, projectMentionLocation?.directoryPath, referenceWorkspaceId]);

  const mentionOptions = useMemo((): MentionOption[] => {
    if (mentionQuery === null) return [];
    const options: MentionOption[] = [];
    const normalizedQuery = mentionQuery.query.toLocaleLowerCase();
    if (groupChat !== null) {
      if (groupMentionRoster?.instanceId !== groupChat.instanceId
        || mentionQuery.query.includes("/")) return [];
      if ("全体成员".includes(normalizedQuery) && findComposerReferenceRanges(composerValue, ["@全体成员"]).length === 0) options.push({ kind: "all", value: { id: "all-members", name: "全体成员" } });
      if (selectedConversationMentions.length >= MAX_SELECTED_CONVERSATION_MENTIONS) return options;
      return [...options, ...groupMentionRoster.members.filter(member => !member.isArchived
        && member.name.toLocaleLowerCase().includes(normalizedQuery)
        && !selectedConversationMentions.some(selected => selected.id === member.conversationId))
        .flatMap((member): MentionOption[] => {
          const conversation = relatedSessions.find(candidate => candidate.id === member.conversationId);
          return conversation === undefined ? [] : [{ kind: "conversation", member,
            value: { ...conversation, title: member.name } }];
        })].slice(0, 12);
    }
    const canMentionTeams = session.parentConversationId === null
      && session.threadKind === "agent"
      && !teamManaged;
    if (canMentionTeams) {
      options.push(...teamInstances
        .filter((instance) =>
          !selectedTeamMentions.some((selected) => selected.id === instance.id)
          && instance.name.toLocaleLowerCase().includes(normalizedQuery)
          && (
            instance.scope === "global"
            || (instance.scope === "project" && instance.projectId === session.projectId)
          )
        )
        .slice(0, 8)
        .map((instance): MentionOption => ({
          kind: "team",
          value: {
            id: instance.id,
            name: instance.name,
            scope: instance.scope,
          },
        })));
    }
    if (
      !mentionQuery.query.includes("/")
      && selectedConversationMentions.length < MAX_SELECTED_CONVERSATION_MENTIONS
    ) {
      const conversations = [...new Map([
        ...relatedSessions.filter((candidate) => candidate.parentConversationId === session.id && !candidate.isArchived),
        ...availableConversationMentions,
      ].map((candidate) => [candidate.id, candidate])).values()];
      options.push(...conversations
        .filter((conversation) =>
          !selectedConversationMentions.some((selected) => selected.id === conversation.id)
          && conversation.title.toLocaleLowerCase().includes(normalizedQuery)
        )
        .slice(0, 12)
        .map((value): MentionOption => ({ kind: "conversation", value })));
    }
    if (
      referenceWorkspaceId !== null
      && projectMentionLocation !== null
      && projectMentionListing?.workspaceId === referenceWorkspaceId
      && projectMentionListing.directoryPath === projectMentionLocation.directoryPath
      && activeProjectFileMentions.length < MAX_SELECTED_PROJECT_FILE_MENTIONS
    ) {
      const entryQuery = projectMentionLocation.entryQuery.toLocaleLowerCase();
      options.push(...projectMentionListing.entries
        .filter((entry) =>
          entry.kind !== "symlink"
          && entry.name.toLocaleLowerCase().includes(entryQuery)
          && (
            entry.kind === "directory"
            || !activeProjectFileMentions.some((selected) => selected.path === entry.path)
          )
        )
        .slice(0, 24)
        .map((entry): MentionOption => ({
          kind: entry.kind === "directory" ? "directory" : "file",
          value: {
            name: entry.name,
            path: entry.path,
            workspaceId: referenceWorkspaceId,
          },
        })));
    }
    const groupOrder = ["conversation", "team", "directory", "file"];
    return options.sort((a, b) => groupOrder.indexOf(a.kind) - groupOrder.indexOf(b.kind));
  }, [
    composerValue,
    activeProjectFileMentions,
    availableConversationMentions,
    mentionQuery,
    projectMentionListing,
    projectMentionLocation,
    referenceWorkspaceId,
    relatedSessions,
    selectedConversationMentions,
    selectedTeamMentions,
    session.id,
    session.parentConversationId,
    session.projectId,
    session.threadKind,
    teamManaged,
    teamInstances,
    groupChat,
    groupMentionRoster,
  ]);

  const slashOptions = useMemo(() => {
    if (slashQuery === null) return [];
    const query = slashQuery.query.toLocaleLowerCase();
    const allowedSkillIds = selectedAgent?.capabilityScope === "custom"
      ? new Set(selectedAgent.skillIds)
      : null;
    const commands: SlashOption[] = SLASH_COMMANDS
      .filter((command) =>
        command.name.includes(query)
        || command.title.toLocaleLowerCase().includes(query)
      )
      .map((command) => ({ kind: "command", value: command }));
    const skills: SlashOption[] = slashSkills
      .filter((skill) =>
        skill.enabled
        && (allowedSkillIds === null || allowedSkillIds.has(skill.id))
        && (skill.scope === "user"
          || (skill.scope === "project" && session.projectId !== null)
          || (skill.scope === "team" && session.teamId !== null))
        && (
          skill.id.toLocaleLowerCase().includes(query)
          || skill.name.toLocaleLowerCase().includes(query)
          || skill.description.toLocaleLowerCase().includes(query)
        )
      )
      .sort((left, right) => Number(left.origin === "system") - Number(right.origin === "system"))
      .map((skill) => ({ kind: "skill", value: skill }));
    return [...commands, ...skills];
  }, [selectedAgent, session.projectId, session.teamId, slashQuery, slashSkills]);

  const mentionReferenceRanges = findComposerReferenceRanges(composerValue, [
    ...(groupChat === null ? [] : ["@全体成员"]),
    ...selectedConversationMentions.map((mention) => `@${mention.title}`),
    ...selectedTeamMentions.map((mention) => `@${mention.name}`),
    ...activeProjectFileMentions.map((mention) => `@${mention.path}`),
    ...SLASH_COMMANDS.map((command) => `/${command.name}`),
    ...slashSkills.map((skill) => `/${skill.id}`),
  ]);
  const quoteReferenceRanges: ComposerReferenceRange[] = findInlineQuoteRanges(composerValue, draftQuotes)
    .map((range) => ({
      start: range.start,
      end: range.end,
      kind: "quote",
      sourceKind: range.quote.sourceKind,
      quotePreview: [
        range.quote.sourceLabel,
        range.quote.sourceDetail !== range.quote.sourceLabel ? range.quote.sourceDetail : undefined,
        range.quote.lineRange,
        range.quote.text.length > 420 ? `${range.quote.text.slice(0, 420)}…` : range.quote.text,
      ].filter(Boolean).join("\n"),
    }));
  const composerReferences: ComposerReferenceRange[] = [
    ...mentionReferenceRanges,
    ...quoteReferenceRanges,
  ];

  const changeComposerValue = useCallback((nextValue: string, caret: number): void => {
    const contains = (label: string): boolean => findComposerReferenceRanges(nextValue, [label]).length > 0;
    setSelectedConversationMentions((current) => current.filter((mention) => contains(`@${mention.title}`)));
    setSelectedTeamMentions((current) => current.filter((mention) => contains(`@${mention.name}`)));
    setSelectedProjectFileMentions((current) => current.filter((mention) => contains(`@${mention.path}`)));
    const nextQuoteRanges = findInlineQuoteRanges(nextValue, draftQuotes);
    setDraftQuotes((current) => {
      if (current.length === 0) return current;
      const retained = new Set(findInlineQuoteRanges(nextValue, current).map((range) => range.quote.id));
      if (retained.size === current.length) return current;
      return current.filter((quote) => retained.has(quote.id));
    });
    setComposerValue(nextValue);
    const rawMentionQuery = findMentionQuery(nextValue, caret);
    const nextMentionQuery = rawMentionQuery !== null
      && !nextQuoteRanges.some((range) => rawMentionQuery.start < range.end && rawMentionQuery.end > range.start)
      ? rawMentionQuery
      : null;
    const rawSlashQuery = nextMentionQuery === null ? findSlashQuery(nextValue, caret) : null;
    const nextSlashQuery = rawSlashQuery !== null
      && !nextQuoteRanges.some((range) => rawSlashQuery.start < range.end && rawSlashQuery.end > range.start)
      ? rawSlashQuery
      : null;
    setMentionQuery(nextMentionQuery);
    setSlashQuery(nextSlashQuery);
    setMentionSelectionIndex(0);
  }, [draftQuotes, setComposerValue, setDraftQuotes]);

  const selectMention = useCallback((option: MentionOption): void => {
    if (mentionQuery === null) return;
    const insertedText = option.kind === "directory"
      ? `@${option.value.path}/`
      : `@${option.kind === "conversation"
        ? option.value.title
        : option.kind === "team" || option.kind === "all" ? option.value.name : option.value.path} `;
    const nextValue = `${composerValue.slice(0, mentionQuery.start)}${insertedText}${composerValue.slice(mentionQuery.end)}`;
    const nextCaret = mentionQuery.start + insertedText.length;
    changeComposerValue(nextValue, nextCaret);
    if (option.kind === "conversation") {
      setSelectedConversationMentions((current) =>
        current.some((selected) => selected.id === option.value.id)
          ? current
          : current.length >= MAX_SELECTED_CONVERSATION_MENTIONS
            ? current
            : [...current, option.value]
      );
    } else if (option.kind === "team") {
      setSelectedTeamMentions((current) => current.some((selected) => selected.id === option.value.id)
        ? current
        : [...current, option.value]);
    } else if (option.kind === "file") {
      setSelectedProjectFileMentions((current) =>
        current.some((selected) => selected.path === option.value.path)
          ? current
          : current.length >= MAX_SELECTED_PROJECT_FILE_MENTIONS
            ? current
            : [...current, option.value]
      );
    }
    setMentionQuery(option.kind === "directory"
      ? {
        end: nextCaret,
        query: `${option.value.path}/`,
        start: mentionQuery.start,
      }
      : null);
    setSlashQuery(null);
    setMentionSelectionIndex(0);
    queueMicrotask(() => {
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  }, [changeComposerValue, composerRef, composerValue, mentionQuery]);

  const selectSlashOption = useCallback((option: SlashOption): void => {
    if (slashQuery === null) return;
    const optionName = option.kind === "skill" ? option.value.id : option.value.name;
    const insertedText = `/${optionName} `;
    const nextValue = `${composerValue.slice(0, slashQuery.start)}${insertedText}${composerValue.slice(slashQuery.end)}`;
    const nextCaret = slashQuery.start + insertedText.length;
    changeComposerValue(nextValue, nextCaret);
    setMentionQuery(null);
    setSlashQuery(null);
    setMentionSelectionIndex(0);
    queueMicrotask(() => {
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  }, [changeComposerValue, composerRef, composerValue, slashQuery]);

  const handleMentionOptionClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>): void => {
      const option = mentionOptions[Number(event.currentTarget.dataset.optionIndex)];
      if (option !== undefined) selectMention(option);
    },
    [mentionOptions, selectMention],
  );

  const handleSlashCommandClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>): void => {
      const option = slashOptions[Number(event.currentTarget.dataset.optionIndex)];
      if (option !== undefined) selectSlashOption(option);
    },
    [selectSlashOption, slashOptions],
  );

  useEffect(() => {
    composerRef.current?.closest('.conversation-workspace__composer')?.querySelector<HTMLElement>(
      '.conversation-mention-menu [aria-selected="true"]',
    )?.scrollIntoView?.({ block: "nearest" });
  }, [composerRef, mentionSelectionIndex]);

  const clearMentionsAndQueries = useCallback((): void => {
    setMentionQuery(null);
    setSlashQuery(null);
    setSelectedConversationMentions([]);
    setSelectedTeamMentions([]);
    setSelectedProjectFileMentions([]);
  }, []);

  const addConversationMention = useCallback((mention: ConversationMention): boolean => {
    if (mention.id === session.id || groupChat !== null) return false;
    const mentionToken = `@${mention.title}`;
    const hasToken = findComposerReferenceRanges(composerValue, [mentionToken]).length > 0;
    const alreadySelected = selectedConversationMentions.some(
      (selected) => selected.id === mention.id,
    );
    if (alreadySelected && hasToken) {
      queueMicrotask(() => composerRef.current?.focus());
      return true;
    }
    if (!alreadySelected && selectedConversationMentions.length >= MAX_SELECTED_CONVERSATION_MENTIONS) {
      return false;
    }

    const textarea = composerRef.current;
    const selectionStart = textarea?.selectionStart ?? composerValue.length;
    const selectionEnd = textarea?.selectionEnd ?? selectionStart;
    const before = composerValue.slice(0, selectionStart);
    const after = composerValue.slice(selectionEnd);
    const prefix = before.length > 0 && !/\s$/u.test(before) ? " " : "";
    const insertedText = `${prefix}${mentionToken} `;
    const nextValue = `${before}${insertedText}${after}`;
    const nextCaret = before.length + insertedText.length;

    changeComposerValue(nextValue, nextCaret);
    if (!alreadySelected) {
      setSelectedConversationMentions((current) =>
        current.some((selected) => selected.id === mention.id)
          || current.length >= MAX_SELECTED_CONVERSATION_MENTIONS
          ? current
          : [...current, mention],
      );
    }
    setMentionQuery(null);
    setSlashQuery(null);
    setMentionSelectionIndex(0);
    queueMicrotask(() => {
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
    return true;
  }, [
    changeComposerValue,
    composerRef,
    composerValue,
    groupChat,
    selectedConversationMentions,
    session.id,
  ]);

  return {
    activeProjectFileMentions,
    addConversationMention,
    changeComposerValue,
    clearMentionsAndQueries,
    composerReferences,
    handleMentionOptionClick,
    handleSlashCommandClick,
    mentionOptions,
    mentionQuery,
    mentionSelectionIndex,
    selectMention,
    selectSlashOption,
    selectedConversationMentions,
    selectedProjectFileMentions,
    selectedTeamMentions,
    setMentionQuery,
    setMentionSelectionIndex,
    setSelectedConversationMentions,
    setSelectedProjectFileMentions,
    setSelectedTeamMentions,
    setSlashQuery,
    slashOptions,
    slashQuery,
  };
}
