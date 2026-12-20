import type { ReactElement } from "react";
import { Bot, MessageSquareText, SquarePen } from "lucide-react";
import type { ProjectSummary } from "@agent/protocol";

export function ProjectConversationEmpty({
  activeProject,
  isCreatingSession,
  onCreateProjectSession,
  onCreateTemporarySession,
}: {
  activeProject: ProjectSummary | null;
  isCreatingSession: boolean;
  onCreateProjectSession: (projectId: string) => void;
  onCreateTemporarySession: () => void;
}): ReactElement {
  const hasProject = activeProject !== null;

  return (
    <section
      className="conversation-empty"
      aria-labelledby="conversation-empty-heading"
    >
      <header className="conversation-empty__toolbar">
        <span>
          <MessageSquareText aria-hidden="true" size={16} />
          {activeProject?.name ?? "Agent 对话"}
        </span>
      </header>
      <div className="conversation-empty__content">
        <span className="conversation-empty__cube" aria-hidden="true">
          <Bot size={42} strokeWidth={1.7} />
        </span>
        <h1 id="conversation-empty-heading">
          {hasProject ? "开始项目会话" : "从哪里开始"}
        </h1>
        <p>
          {hasProject
            ? `在 ${activeProject.name} 中新建一个会话，开始交给 Agent 处理任务。`
            : "不开项目也可以开始临时对话；需要文件能力时可为对话添加工作目录。"}
        </p>
        <button
          className="conversation-empty__create"
          disabled={isCreatingSession}
          type="button"
          onClick={() => {
            if (activeProject === null) onCreateTemporarySession();
            else onCreateProjectSession(activeProject.id);
          }}
        >
          <SquarePen aria-hidden="true" size={16} />
          <span>{hasProject ? "新建对话" : "开启临时对话"}</span>
        </button>
      </div>
    </section>
  );
}
