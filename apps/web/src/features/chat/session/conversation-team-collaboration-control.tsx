import { useState, type ReactElement } from "react";
import { Check, ChevronDown, UsersRound } from "lucide-react";
import type { TeamInstanceView } from "@agent/protocol";
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
} from "@agent/ui";

export function ConversationTeamCollaborationControl({
  activeTeamInstance,
  disabled = false,
  isProvisioning,
  onDisable,
  onSelectTeam,
  onToggle,
  selectableTeams,
}: {
  activeTeamInstance: TeamInstanceView | null;
  disabled?: boolean | undefined;
  isProvisioning: boolean;
  onDisable: () => void;
  onSelectTeam: (teamInstanceId: string) => void;
  onToggle: () => Promise<void>;
  selectableTeams: readonly TeamInstanceView[];
}): ReactElement {
  const [pickerOpen, setPickerOpen] = useState(false);
  const enabled = activeTeamInstance !== null;
  const projectTeams = selectableTeams.filter((team) => team.scope === "project");
  const globalTeams = selectableTeams.filter((team) => team.scope === "global");

  return (
    <div className="inline-flex min-w-0 items-center gap-1">
      <IconButton
        type="button"
        iconMotion={isProvisioning ? "none" : "wiggle"}
        label="团队协作"
        tooltipSide="top"
        size="compact"
        variant="quiet"
        aria-busy={isProvisioning || undefined}
        aria-pressed={enabled}
        disabled={disabled || isProvisioning}
        tooltip={
          enabled
            ? `团队协作：${activeTeamInstance.name}（点击关闭）`
            : "开启团队协作（由团队协同执行并展示协作图）"
        }
        className="shrink-0 aria-pressed:bg-[var(--app-selection)] aria-pressed:text-[var(--app-accent)]"
        onClick={() => void onToggle()}
      >
        {isProvisioning ? (
          <Spinner aria-hidden="true" size={16} />
        ) : (
          <UsersRound aria-hidden="true" size={16} />
        )}
      </IconButton>

      {enabled ? (
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            render={(
              <button
                aria-label="选择协作团队"
                className="inline-flex h-7 max-w-[136px] items-center gap-1 rounded-[var(--app-radius-small)] border border-[var(--app-selection-border)] bg-[var(--app-selection)] px-2 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-accent)] transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                disabled={disabled}
                type="button"
              >
                <span className="min-w-0 truncate">{activeTeamInstance.name}</span>
                <ChevronDown aria-hidden="true" className="shrink-0 opacity-80" size={12} />
              </button>
            )}
          />
          <PopoverContent
            align="start"
            className="grid w-[224px] gap-1 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-1.5 shadow-lg"
            side="top"
            sideOffset={6}
          >
            <div className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="text-[length:var(--app-font-size-caption)] font-semibold text-[var(--app-muted-foreground)]">
                团队协作模式
              </span>
              <button
                className="rounded-[var(--app-radius-small)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
                type="button"
                onClick={() => {
                  onDisable();
                  setPickerOpen(false);
                }}
              >
                关闭
              </button>
            </div>

            {projectTeams.length > 0 ? (
              <div className="grid gap-0.5">
                <div className="px-2 pt-1 text-[11px] font-medium text-[var(--app-subtle-foreground)]">
                  项目团队
                </div>
                {projectTeams.map((team) => {
                  const selected = team.id === activeTeamInstance.id;
                  return (
                    <button
                      key={team.id}
                      className={`flex h-8 w-full items-center gap-2 rounded-[var(--app-radius-small)] px-2 text-left text-[length:var(--app-font-size-control)] transition-colors hover:bg-[var(--app-hover)] ${
                        selected ? "bg-[var(--app-selection)] font-medium text-[var(--app-accent)]" : "text-[var(--app-foreground)]"
                      }`}
                      type="button"
                      onClick={() => {
                        onSelectTeam(team.id);
                        setPickerOpen(false);
                      }}
                    >
                      <UsersRound aria-hidden="true" className="shrink-0 opacity-80" size={14} />
                      <span className="min-w-0 flex-1 truncate">{team.name}</span>
                      {selected ? <Check aria-hidden="true" className="shrink-0" size={13} /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {globalTeams.length > 0 ? (
              <div className="grid gap-0.5">
                <div className="px-2 pt-1 text-[11px] font-medium text-[var(--app-subtle-foreground)]">
                  全局团队
                </div>
                {globalTeams.map((team) => {
                  const selected = team.id === activeTeamInstance.id;
                  return (
                    <button
                      key={team.id}
                      className={`flex h-8 w-full items-center gap-2 rounded-[var(--app-radius-small)] px-2 text-left text-[length:var(--app-font-size-control)] transition-colors hover:bg-[var(--app-hover)] ${
                        selected ? "bg-[var(--app-selection)] font-medium text-[var(--app-accent)]" : "text-[var(--app-foreground)]"
                      }`}
                      type="button"
                      onClick={() => {
                        onSelectTeam(team.id);
                        setPickerOpen(false);
                      }}
                    >
                      <UsersRound aria-hidden="true" className="shrink-0 opacity-80" size={14} />
                      <span className="min-w-0 flex-1 truncate">{team.name}</span>
                      {selected ? <Check aria-hidden="true" className="shrink-0" size={13} /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
