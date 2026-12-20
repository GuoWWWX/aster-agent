import { describe, expect, it, vi } from "vitest";
import {
  buildEditorLaunchArgs,
  launchSystemEditor,
  probeSystemEditors,
  type DetectedSystemEditor,
} from "./system-editors.js";

describe("system-editors", () => {
  it("probes installed editors on win32 including PATH fallback", async () => {
    const existing = new Set([
      "C:\\Users\\demo\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe",
      "D:\\Tools\\bin\\Cursor.exe",
      "C:\\Windows\\System32\\notepad.exe",
    ]);

    const editors = await probeSystemEditors({
      platform: "win32",
      env: {
        LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local",
        PATH: "D:\\Tools\\bin;C:\\Windows\\System32",
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
        SystemRoot: "C:\\Windows",
      },
      exists: (target) => Promise.resolve(existing.has(target)),
    });

    expect(editors.map((item) => item.id)).toEqual(["vscode", "cursor", "notepad"]);
    expect(editors[0]?.command).toBe("C:\\Users\\demo\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe");
    expect(editors[1]?.command).toBe("D:\\Tools\\bin\\Cursor.exe");
  });

  it("builds line-aware launch arguments per editor mode", () => {
    const vscode: DetectedSystemEditor = { id: "vscode", name: "VS Code", command: "code", mode: "goto" };
    const sublime: DetectedSystemEditor = { id: "sublime", name: "Sublime Text", command: "subl", mode: "colon" };
    const notepadpp: DetectedSystemEditor = { id: "notepadpp", name: "Notepad++", command: "notepad++.exe", mode: "notepadpp" };
    const notepad: DetectedSystemEditor = { id: "notepad", name: "记事本", command: "notepad.exe", mode: "plain" };

    expect(buildEditorLaunchArgs(vscode, "D:\\repo\\a.ts", 42)).toEqual(["--goto", "D:\\repo\\a.ts:42"]);
    expect(buildEditorLaunchArgs(vscode, "D:\\repo\\a.ts")).toEqual(["D:\\repo\\a.ts"]);
    expect(buildEditorLaunchArgs(sublime, "D:\\repo\\a.ts", 7)).toEqual(["D:\\repo\\a.ts:7"]);
    expect(buildEditorLaunchArgs(notepadpp, "D:\\repo\\a.ts", 19)).toEqual(["-n19", "D:\\repo\\a.ts"]);
    expect(buildEditorLaunchArgs(notepad, "D:\\repo\\a.ts", 19)).toEqual(["D:\\repo\\a.ts"]);
  });

  it("launches the matched editor and rejects unknown editor ids", async () => {
    const spawnProcess = vi.fn<(_command: string, _args: readonly string[]) => Promise<void>>().mockResolvedValue();
    const editors: DetectedSystemEditor[] = [
      { id: "vscode", name: "VS Code", command: "C:\\Code.exe", mode: "goto" },
    ];

    await launchSystemEditor("vscode", "D:\\repo\\app.ts", 15, { editors, spawnProcess });
    expect(spawnProcess).toHaveBeenCalledWith("C:\\Code.exe", ["--goto", "D:\\repo\\app.ts:15"]);

    await expect(launchSystemEditor("missing", "D:\\repo\\app.ts", undefined, { editors, spawnProcess })).rejects.toThrow("未检测到可用的系统编辑器");
  });
});
