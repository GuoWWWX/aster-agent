import { useState } from "react";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Circle, CircleDot, GitBranch, RotateCcw } from "lucide-react";
import { Button, IconButton, Select, SelectContent, SelectItem, SelectTrigger } from "@agent/ui";
import type { Workflow } from "./workflow-model.js";

const statuses = {
  done: { Icon: CheckCircle2, label: "已完成", color: "var(--app-status-success-fg)" },
  active: { Icon: CircleDot, label: "进行中", color: "var(--app-accent)" },
  pending: { Icon: Circle, label: "待开始", color: "var(--app-muted-foreground)" },
  blocked: { Icon: AlertCircle, label: "受阻", color: "var(--app-status-warning-fg)" },
};

function Picker({ label, options, index, onChange }: {
  label: string; options: string[]; index: number; onChange: (next: number) => void;
}) {
  return <Select value={String(index)} onValueChange={value => {
    if (value !== null && options[Number(value)] !== undefined) onChange(Number(value));
  }}>
    <SelectTrigger aria-label={label} className="h-8 w-full min-w-0">
      <span className="min-w-0 truncate">{options[index]}</span>
    </SelectTrigger>
    <SelectContent>{options.map((option, i) => <SelectItem key={i} value={String(i)}>{option}</SelectItem>)}</SelectContent>
  </Select>;
}

export function WorkflowPreview({ workflow }: { workflow: Workflow }) {
  const [scenario, setScenario] = useState(0);
  const [index, setIndex] = useState(0);
  const { steps } = workflow.scenarios[scenario]!;
  const step = steps[index]!;
  return <section aria-label={workflow.title} className="my-3 grid min-w-0 grid-cols-1 gap-3 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] p-3 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
    <header className="flex items-center gap-2">
      <GitBranch size={16} className="shrink-0 text-[var(--app-muted-foreground)]" />
      <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{workflow.title}</span>
      <span className="shrink-0 text-xs text-[var(--app-muted-foreground)]">流程推演</span>
      <IconButton label="回到第一步" size="compact" disabled={index === 0} onClick={() => setIndex(0)}><RotateCcw size={14} /></IconButton>
    </header>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(185px,100%),1fr))] gap-2">
      {workflow.scenarios.length > 1 && <Picker label="选择推演场景" options={workflow.scenarios.map(item => item.label)} index={scenario}
        onChange={value => { setIndex(0); setScenario(value); }} />}
      <Picker label="跳转步骤" options={steps.map((item, i) => `${i + 1} · ${item.title}`)} index={index} onChange={setIndex} />
    </div>
    <div className="flex gap-1" aria-hidden="true">{steps.map((_, i) =>
      <span key={i} className="h-1 flex-1 rounded-full" style={{ background: i <= index ? "var(--app-accent)" : "var(--app-border)" }} />)}
    </div>
    <div className="grid min-w-0 grid-cols-1 gap-2 [overflow-wrap:anywhere]" aria-live="polite" aria-atomic="true">
      <div className="grid gap-1 rounded-[var(--app-radius)] bg-[var(--app-selection-surface)] px-3 py-2 text-center">
        <span className="font-semibold text-[var(--app-selection-foreground)]">{step.title}</span>
        {step.detail && <span className="whitespace-pre-wrap text-[var(--app-muted-foreground)]">{step.detail}</span>}
      </div>
      {!!step.branches?.length && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-2">
        {step.branches.map((branch, i) => {
          const { Icon, label, color } = statuses[branch.status];
          return <div key={i} className="min-w-0 rounded-[var(--app-radius)] border border-[var(--app-border)] px-2.5 py-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-medium">{branch.label}</span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs" style={{ color }}><Icon size={13} />{label}</span>
            </div>
            {branch.detail && <div className="mt-1 whitespace-pre-wrap text-xs text-[var(--app-muted-foreground)]">{branch.detail}</div>}
          </div>;
        })}
      </div>}
    </div>
    <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--app-border)] pt-2">
      <span className="mr-auto text-xs tabular-nums text-[var(--app-muted-foreground)]">{index + 1} / {steps.length}</span>
      <Button size="sm" variant="secondary" disabled={index === 0} onClick={() => setIndex(i => Math.max(0, i - 1))}>
        <ChevronLeft size={14} />上一步
      </Button>
      <Button size="sm" disabled={index === steps.length - 1} onClick={() => setIndex(i => Math.min(steps.length - 1, i + 1))}>
        下一步<ChevronRight size={14} />
      </Button>
    </footer>
  </section>;
}
