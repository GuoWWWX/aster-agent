// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ProjectEntry } from "@agent/protocol";
import { DirectoryPreview } from "./sidebar-directory-preview.js";

it("counts only direct entries, bounds large listings and opens a selected child", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const open = vi.fn();
  const refresh = vi.fn();
  const render = (entries: ProjectEntry[], truncated: boolean) => act(() => root.render(
    <DirectoryPreview
      name="src"
      listing={{ projectId: "project", directoryPath: "src", entries, truncated }}
      isTreeCollapsed
      projectRootPath="/work"
      onToggleTree={vi.fn()}
      onRefresh={refresh}
      onLocate={vi.fn()}
      onOpen={open}
    />,
  ));
  try {
    render([], false);
    expect(host.textContent).toContain("此文件夹为空");
    expect(host.textContent).toContain("/work/src");
    const entries: ProjectEntry[] = [
      { name: "child", path: "src/child", kind: "directory" },
      { name: "link", path: "src/link", kind: "symlink" },
      ...Array.from({ length: 55 }, (_, index) => ({
        name: index + ".ts", path: "src/" + index + ".ts", kind: "file" as const,
      })),
    ];
    render(entries, true);
    expect(host.textContent).toContain("55 个文件 · 1 个子文件夹 · 1 个符号链接");
    expect(host.textContent).toContain("仅统计已返回");
    expect(host.querySelector('[title="54.ts"]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[title="child"]')!.click());
    expect(open).toHaveBeenCalledWith(entries[0]);
    act(() => Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("显示更多"))!.click());
    act(() => host.querySelector<HTMLButtonElement>('[title="54.ts"]')!.click());
    expect(open).toHaveBeenCalledWith(entries.at(-1));
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="刷新文件夹"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
