// @vitest-environment jsdom
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AgentMarkdownWorkspaceScope } from "../../../components/markdown/markdown-workspace.js";
import { FileChangeResult } from "./file-change-result.js";

it("keeps the diff header background inert and uses the workspace menu on the filename", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => {
      root.render(<TooltipProvider>
        <AgentMarkdownWorkspaceScope projectId="p" onOpenFile={open} projectRootPath="/root" agentClient={new MockAgentClient()}>
          <FileChangeResult diff={"--- a/src/Demo.jsx\n+++ b/src/Demo.jsx\n@@ -1 +1 @@\n-old\n+new"} toolName="replace_in_file" result={null} onOpenProjectFile={open} />
        </AgentMarkdownWorkspaceScope>
      </TooltipProvider>);
      await Promise.resolve();
    });
    const header = host.querySelector<HTMLElement>(".tool-file-change__header")!;
    const file = header.querySelector<HTMLButtonElement>("button.tool-file-change__path")!;
    act(() => { header.click(); header.querySelector("svg")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(open).not.toHaveBeenCalled();
    expect(file.textContent).toBe("Demo.jsx");
    act(() => file.click());
    expect(open).toHaveBeenCalledOnce();
    await act(async () => {
      file.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 30 }));
      await Promise.resolve();
    });
    for (const label of ["在右侧打开", "在右侧预览", "复制相对路径", "复制绝对路径", "在资源管理器中打开"]) expect(document.body.textContent).toContain(label);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
