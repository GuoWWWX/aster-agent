// @vitest-environment jsdom

import { BUILTIN_ICON_THEMES, type IconThemeId } from "@agent/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { FileTypeIcon } from "./file-type-icon.js";
import {
  fileTypeIconMarkup,
  isRecognizedFileTypePath,
} from "./file-type-icon-data.js";
import { FolderIcon } from "./folder-icon.js";

let root: Root | null = null;

function renderNode(element: React.ReactElement): string {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
  const html = container.innerHTML;
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
  return html;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe("FileTypeIcon", () => {
  it("renders IDEA 2026 vector document icons with semantic attributes", () => {
    expect(isRecognizedFileTypePath("notes.txt")).toBe(true);
    expect(isRecognizedFileTypePath("NOTES.TXT")).toBe(true);
    expect(fileTypeIconMarkup("notes.txt")).toContain('data-document-kind="txt"');
    expect(fileTypeIconMarkup("notes.txt")).toContain("<path");
    expect(fileTypeIconMarkup("README.md")).toContain('data-document-kind="md"');
    expect(fileTypeIconMarkup("README.mdx")).toContain('data-document-kind="mdx"');
    expect(fileTypeIconMarkup("README.md")).not.toContain("#755838");
    expect(fileTypeIconMarkup("guide.pdf")).toContain('data-document-kind="pdf"');
    expect(fileTypeIconMarkup("guide.pdf")).toContain("#dc2626");
  });

  it("distinguishes modern and legacy Word formats", () => {
    expect(isRecognizedFileTypePath("docs/report.doc")).toBe(true);
    expect(isRecognizedFileTypePath("docs/report.docx?download=1")).toBe(true);
    expect(fileTypeIconMarkup("docs/report.docx")).toContain("<svg");
    expect(fileTypeIconMarkup("docs/report.docx")).toContain('data-office-variant="solid"');
    expect(fileTypeIconMarkup("docs/report.doc")).toContain('data-office-variant="outline"');
    expect(fileTypeIconMarkup("docs/report.docx")).not.toBe(fileTypeIconMarkup("docs/report.doc"));
    expect(fileTypeIconMarkup("docs/report.docx")).not.toBe(fileTypeIconMarkup("docs/report.unknown"));
  });

  it("uses matching solid and outlined variants for spreadsheet and presentation formats", () => {
    expect(isRecognizedFileTypePath("data/report.csv")).toBe(true);
    expect(isRecognizedFileTypePath("data/report.tsv")).toBe(true);
    expect(fileTypeIconMarkup("data/report.xlsx")).toContain('data-office-variant="solid"');
    expect(fileTypeIconMarkup("data/report.csv")).toContain('data-office-variant="outline"');
    expect(fileTypeIconMarkup("data/report.xlsx")).not.toBe(fileTypeIconMarkup("data/report.xls"));
    expect(fileTypeIconMarkup("data/report.xlsx")).not.toBe(fileTypeIconMarkup("data/report.csv"));
    expect(fileTypeIconMarkup("slides/report.pptx")).not.toBe(fileTypeIconMarkup("slides/report.ppt"));
  });

  it("uses a dedicated Rust icon instead of the generic file icon", () => {
    expect(isRecognizedFileTypePath("src/core/convert.rs")).toBe(true);
    expect(fileTypeIconMarkup("src/core/convert.rs")).not.toBe(fileTypeIconMarkup("src/core/convert.unknown"));
    expect(fileTypeIconMarkup("src/core/convert.rs")).toContain("<svg");
  });

  it("uses a dedicated Git icon for .gitignore files", () => {
    expect(isRecognizedFileTypePath(".gitignore")).toBe(true);
    expect(isRecognizedFileTypePath("nested/.GITIGNORE")).toBe(true);
    expect(fileTypeIconMarkup(".gitignore")).toContain("#dd4c35");
    expect(fileTypeIconMarkup(".gitignore")).not.toBe(fileTypeIconMarkup(".unknown"));
  });

  it("does not classify an ordinary website as a file path", () => {
    expect(isRecognizedFileTypePath("https://example.com")).toBe(false);
  });

  it("renders visibly distinct file, java, and folder SVG markup for every built-in icon theme", () => {
    const themeIds: IconThemeId[] = BUILTIN_ICON_THEMES.map((theme) => theme.id);
    const tsxOutputs = new Set<string>();
    const javaOutputs = new Set<string>();
    const folderOutputs = new Set<string>();

    expect(themeIds).toContain("classic");

    for (const iconThemeId of themeIds) {
      act(() => {
        useWorkbenchUiStore.setState({ iconThemeId });
      });
      const tsxMarkup = renderNode(<FileTypeIcon path="App.tsx" size={16} />);
      const javaMarkup = renderNode(
        <FileTypeIcon javaDeclarationKind="interface" path="Service.java" size={16} />,
      );
      const folderMarkup = renderNode(<FolderIcon name="src" open size={16} />);
      expect(tsxMarkup).toContain(`data-icon-theme="${iconThemeId}"`);
      expect(javaMarkup).toContain(`data-icon-theme="${iconThemeId}"`);
      expect(folderMarkup).toContain(`data-folder-theme="${iconThemeId}"`);
      if (iconThemeId === "default" || iconThemeId === "classic") {
        expect(folderMarkup).not.toContain("#548AF7");
        expect(folderMarkup).not.toContain("#6B96E8");
      }
      tsxOutputs.add(tsxMarkup);
      javaOutputs.add(javaMarkup);
      folderOutputs.add(folderMarkup);
    }

    expect(tsxOutputs.size).toBe(themeIds.length);
    expect(javaOutputs.size).toBe(themeIds.length);
    expect(folderOutputs.size).toBe(themeIds.length);
  });

  it("recognizes and renders multicolor icons for extended engineering and media formats", () => {
    const samples: Array<[string, string]> = [
      ["cmd/server.go", "go"],
      ["src/engine.cpp", "cpp"],
      ["scripts/train.py", "py"],
      ["docs/spec.pdf", "pdf"],
      ["dist/release.zip", "zip"],
      ["media/demo.mp4", "video"],
      ["data/cache.sqlite", "sqlite"],
      [".env.local", "dotenv"],
      ["package.json", "npm"],
      ["tsconfig.app.json", "tsconfig"],
      ["LICENSE", "license"],
    ];

    for (const [samplePath, kind] of samples) {
      expect(isRecognizedFileTypePath(samplePath)).toBe(true);
      const markup = fileTypeIconMarkup(samplePath, 16, "default");
      expect(markup).toContain(`data-file-icon-kind="${kind}"`);
      expect(markup).toContain("<svg");
      expect(markup).not.toBe(fileTypeIconMarkup("plain.unknown", 16, "default"));
    }

    expect(fileTypeIconMarkup("src/App.tsx", 16, "default")).not.toBe(
      fileTypeIconMarkup("src/App.tsx", 16, "vivid"),
    );
    expect(fileTypeIconMarkup("src/App.tsx", 16, "classic")).toContain('data-icon-theme="classic"');
  });
});
