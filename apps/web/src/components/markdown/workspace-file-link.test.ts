import { describe, expect, it } from "vitest";
import {
  formatFileReferenceLineBadge,
  isLocalFileReferenceHref,
  parseWorkspaceFileReference,
  resolveWorkspaceFileLink,
} from "./workspace-file-link.js";

describe("workspace file links", () => {
  it("resolves Markdown relative paths through the project path contract", () => {
    expect(resolveWorkspaceFileLink("QuickSortDegenerate.java")).toBe("QuickSortDegenerate.java");
    expect(resolveWorkspaceFileLink("./src/quicksort_degenerate.py#L12")).toBe("src/quicksort_degenerate.py");
    expect(resolveWorkspaceFileLink("src/../quicksort-degenerate.js")).toBe("quicksort-degenerate.js");
    expect(resolveWorkspaceFileLink("%E4%BB%A3%E7%A0%81.java")).toBe("代码.java");
  });

  it("does not turn absolute paths or file URLs into workspace paths in legacy helper", () => {
    for (const href of ["D:/Projects/sort/a.java", "file:///D:/Projects/sort/src/test.py", "/home/me/sort/a.js", "\\\\server\\share\\a.py"]) {
      expect(resolveWorkspaceFileLink(href)).toBeNull();
    }
  });

  it("rejects escaping, malformed and external paths", () => {
    for (const href of ["../a.java", "%2e%2e/a.py", "https://example.com/a.js", "//example.com/a.js", "javascript:alert(1)", "sandbox:/mnt/data/a.py", "bad%ZZ.py", "a%00.py", "file://server/share/a.py", "./D:/a.py", "src/../D:/a.py"]) {
      expect(resolveWorkspaceFileLink(href)).toBeNull();
      expect(parseWorkspaceFileReference(href, "D:/Projects/sort")).toBeNull();
    }
  });

  it("parses line ranges, colon line numbers, and in-project absolute or file:// paths", () => {
    expect(parseWorkspaceFileReference("./src/app.ts#L10-L24")).toEqual({
      endLine: 24,
      fragment: "#L10-L24",
      path: "src/app.ts",
      startLine: 10,
    });
    expect(parseWorkspaceFileReference("run_step.py:175")).toEqual({
      endLine: 175,
      fragment: "#L175",
      path: "run_step.py",
      startLine: 175,
    });
    expect(parseWorkspaceFileReference("docs/readme.md#%E5%AE%89%E8%A3%85")).toEqual({
      fragment: "#安装",
      path: "docs/readme.md",
    });
    expect(parseWorkspaceFileReference("D:\\Projects\\sort\\src\\a.ts#L3-8", "d:/projects/sort")).toEqual({
      endLine: 8,
      fragment: "#L3-8",
      path: "src/a.ts",
      startLine: 3,
    });
    expect(parseWorkspaceFileReference("file:///D:/Projects/sort/docs/guide.md#L12", "D:\\Projects\\sort")).toEqual({
      endLine: 12,
      fragment: "#L12",
      path: "docs/guide.md",
      startLine: 12,
    });
    expect(parseWorkspaceFileReference("D:/OtherRepo/outside.ts#L1", "D:/Projects/sort")).toBeNull();
    expect(formatFileReferenceLineBadge(12, 12)).toBe("#L12");
    expect(formatFileReferenceLineBadge(12, 20)).toBe("#L12-20");
    expect(isLocalFileReferenceHref("src/app.ts#L1")).toBe(true);
    expect(isLocalFileReferenceHref("https://example.com/a.ts")).toBe(false);
    expect(isLocalFileReferenceHref("#local-heading")).toBe(false);
  });
});
