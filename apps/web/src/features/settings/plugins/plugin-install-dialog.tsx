import type { PluginCatalogEntry, PluginTemplateKind } from "@agent/protocol";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Segmented,
} from "@agent/ui";
import { useState, type FormEvent, type ReactElement } from "react";
import { getUserErrorMessage, type AgentClient } from "@agent/client";

type ManualInstallMode = "github" | "template";

const MODE_OPTIONS: readonly { label: string; value: ManualInstallMode }[] = [
  { label: "GitHub 仓库", value: "github" },
  { label: "本地模板", value: "template" },
];

const TEMPLATE_OPTIONS: readonly { label: string; value: PluginTemplateKind }[] = [
  { label: "主题包", value: "theme" },
  { label: "技能 + MCP", value: "skill-mcp" },
  { label: "代码工具", value: "code-tool" },
  { label: "全栈模板", value: "fullstack" },
];

export function PluginInstallDialog({
  agentClient,
  onInstalled,
  onOpenChange,
  open,
}: {
  agentClient: AgentClient;
  onInstalled: (entry: PluginCatalogEntry) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}): ReactElement {
  const [mode, setMode] = useState<ManualInstallMode>("github");
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("");
  const [subPath, setSubPath] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateKind, setTemplateKind] = useState<PluginTemplateKind>("theme");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function resetForms(): void {
    setRepository("");
    setRef("");
    setSubPath("");
    setTemplateId("");
    setTemplateName("");
    setTemplateKind("theme");
    setErrorMessage(null);
  }

  async function handleGithubSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedRepo = repository.trim();
    if (trimmedRepo.length === 0) {
      setErrorMessage("请输入 GitHub 仓库地址，例如 owner/repo。");
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const installed = await agentClient.installPluginFromGithub({
        ...(ref.trim().length > 0 ? { ref: ref.trim() } : {}),
        repository: trimmedRepo,
        ...(subPath.trim().length > 0 ? { subPath: subPath.trim() } : {}),
      });
      onInstalled(installed);
      resetForms();
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "从 GitHub 安装插件失败"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTemplateSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedId = templateId.trim();
    const trimmedName = templateName.trim();
    if (trimmedId.length === 0 || trimmedName.length === 0) {
      setErrorMessage("请填写插件 ID 和显示名称。");
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await agentClient.createPluginTemplate({
        id: trimmedId,
        name: trimmedName,
        template: templateKind,
      });
      onInstalled(created);
      resetForms();
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "生成本地插件模板失败"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setErrorMessage(null);
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="gap-4 p-5 sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>手动安装或开发插件</DialogTitle>
          <DialogDescription>
            支持直接拉取 GitHub 声明式插件仓库，或在本地生成可二次开发的标准插件目录骨架。
          </DialogDescription>
        </DialogHeader>

        <Segmented
          ariaLabel="选择手动安装方式"
          fullWidth
          options={MODE_OPTIONS}
          size="sm"
          value={mode}
          onChange={(nextMode) => {
            setErrorMessage(null);
            setMode(nextMode);
          }}
        />

        {errorMessage ? (
          <div
            role="alert"
            className="rounded-[var(--app-radius)] border border-[var(--app-danger)]/35 bg-[var(--app-danger)]/10 px-3 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-danger)]"
          >
            {errorMessage}
          </div>
        ) : null}

        {mode === "github" ? (
          <form className="grid gap-3" onSubmit={(event) => void handleGithubSubmit(event)}>
            <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              <span>GitHub 仓库</span>
              <Input
                aria-label="GitHub 仓库地址"
                placeholder="例如 owner/repo 或 GitHub 仓库链接"
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                <span>分支或标签（可选）</span>
                <Input
                  aria-label="分支或标签（可选）"
                  placeholder="main"
                  value={ref}
                  onChange={(event) => setRef(event.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                <span>插件子目录（可选）</span>
                <Input
                  aria-label="插件子目录（可选）"
                  placeholder="packages/theme-pack"
                  value={subPath}
                  onChange={(event) => setSubPath(event.target.value)}
                />
              </label>
            </div>
            <div className="rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
              GitHub 插件自动归为社区信任等级：主题与技能默认生效，本地子进程（mcp:stdio）和远端联网（mcp:http）需安装后在详情页手动授权。
            </div>
            <DialogFooter className="mt-1">
              <Button
                disabled={submitting}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button disabled={submitting} size="sm" type="submit">
                {submitting ? "安装中..." : "从 GitHub 安装"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form className="grid gap-3" onSubmit={(event) => void handleTemplateSubmit(event)}>
            <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              <span>插件 ID</span>
              <Input
                aria-label="新插件 ID"
                placeholder="例如 custom.aurora"
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
              />
            </label>
            <label className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              <span>插件名称</span>
              <Input
                aria-label="新插件名称"
                placeholder="例如 极光护眼主题"
                value={templateName}
                onChange={(event) => setTemplateName(event.target.value)}
              />
            </label>
            <div className="grid gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              <span>模板类型</span>
              <Segmented
                ariaLabel="插件模板类型"
                fullWidth
                options={TEMPLATE_OPTIONS}
                size="sm"
                value={templateKind}
                onChange={setTemplateKind}
              />
            </div>
            <div className="rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
              GitHub 插件自动归为社区信任等级：主题与技能默认生效，本地子进程（mcp:stdio）和远端联网（mcp:http）需安装后在详情页手动授权。
            </div>
            <DialogFooter className="mt-1">
              <Button
                disabled={submitting}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button disabled={submitting} size="sm" type="submit">
                {submitting ? "生成中..." : "生成本地模板"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
