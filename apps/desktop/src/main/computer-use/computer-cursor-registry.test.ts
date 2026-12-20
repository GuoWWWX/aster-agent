import { describe, expect, it } from "vitest";
import {
  ComputerCursorRegistry,
  CURSOR_STYLE_PRESETS,
  MAX_CURSORS_PER_OWNER,
  MAX_TOTAL_CURSORS,
} from "./computer-cursor-registry.js";

describe("ComputerCursorRegistry", () => {
  it("assigns distinct styles and conversation titles across concurrent conversations", () => {
    const titles = new Map([
      ["conv-1", "计算器自动演示"],
      ["conv-2", "浏览器搜索百度"],
    ]);
    const registry = new ComputerCursorRegistry((id) => titles.get(id) ?? null);
    const sig1 = new AbortController().signal;
    const sig2 = new AbortController().signal;

    const owner1 = registry.resolveOwnerId(sig1, "conv-1");
    const owner2 = registry.resolveOwnerId(sig2, "conv-2");

    const first = registry.ensurePrimaryCursor(owner1, "conv-1");
    const second = registry.ensurePrimaryCursor(owner2, "conv-2");

    expect(first.cursor.cursorId).toBe("conv:conv-1:primary");
    expect(second.cursor.cursorId).toBe("conv:conv-2:primary");
    expect(first.cursor.style).not.toBe(second.cursor.style);
    expect(first.cursor.color).not.toBe(second.cursor.color);
    expect(first.cursor.ownerTag).toBe("计算器自动演示");
    expect(second.cursor.ownerTag).toBe("浏览器搜索百度");
    expect(registry.listActiveCursors()).toHaveLength(2);
  });

  it("reuses primary cursor for first window, allocates distinct styled cursors for additional windows or explicit cursorId", () => {
    const registry = new ComputerCursorRegistry(() => "双窗口任务");
    const signal = new AbortController().signal;
    const owner = registry.resolveOwnerId(signal, "conv-a");

    const win1A = registry.resolveForCommand(owner, { conversationId: "conv-a", windowId: "100" });
    const win1B = registry.resolveForCommand(owner, { conversationId: "conv-a", windowId: "100" });
    expect(win1A.cursor.cursorId).toBe(win1B.cursor.cursorId);
    expect(win1A.cursor.windowId).toBe("100");

    const win2 = registry.resolveForCommand(owner, { conversationId: "conv-a", windowId: "200" });
    expect(win2.cursor.cursorId).toBe("conv:conv-a:win:200");
    expect(win2.cursor.style).not.toBe(win1A.cursor.style);
    expect(win2.cursor.ownerTag).toContain("#2");

    const slotLeft = registry.resolveForCommand(owner, {
      conversationId: "conv-a",
      windowId: "100",
      explicitCursorId: "left",
    });
    const slotRight = registry.resolveForCommand(owner, {
      conversationId: "conv-a",
      windowId: "100",
      explicitCursorId: "right",
    });
    expect(slotLeft.cursor.cursorId).toBe("conv:conv-a:slot:left");
    expect(slotRight.cursor.cursorId).toBe("conv:conv-a:slot:right");
    expect(new Set([
      win1A.cursor.style,
      win2.cursor.style,
      slotLeft.cursor.style,
      slotRight.cursor.style,
    ]).size).toBe(4);
  });

  it("enforces per-owner and global cursor caps via LRU eviction of non-primary cursors", () => {
    const registry = new ComputerCursorRegistry();
    const sig = new AbortController().signal;
    const owner = registry.resolveOwnerId(sig, "c1");

    const allocated: string[] = [];
    for (let i = 1; i <= MAX_CURSORS_PER_OWNER + 1; i++) {
      const res = registry.resolveForCommand(owner, {
        conversationId: "c1",
        windowId: String(100 + i),
      });
      allocated.push(res.cursor.cursorId);
    }
    const ownerCursors = registry.listActiveCursors().filter((c) => c.ownerId === owner);
    expect(ownerCursors).toHaveLength(MAX_CURSORS_PER_OWNER);
    expect(ownerCursors.some((c) => c.cursorId === allocated[1])).toBe(false);

    for (let cIdx = 2; cIdx <= 7; cIdx++) {
      const convSig = new AbortController().signal;
      const convOwner = registry.resolveOwnerId(convSig, `conv-${cIdx}`);
      registry.resolveForCommand(convOwner, { conversationId: `conv-${cIdx}`, windowId: String(900 + cIdx) });
    }
    expect(registry.listActiveCursors().length).toBeLessThanOrEqual(MAX_TOTAL_CURSORS);
    expect(CURSOR_STYLE_PRESETS).toHaveLength(6);
  });

  it("cleans up secondary cursors on idle release and removes all owner cursors when other runs remain", () => {
    const registry = new ComputerCursorRegistry();
    const s1 = new AbortController().signal;
    const s2 = new AbortController().signal;
    const o1 = registry.resolveOwnerId(s1, "conv-1");
    const o2 = registry.resolveOwnerId(s2, "conv-2");

    registry.resolveForCommand(o1, { conversationId: "conv-1", windowId: "1" });
    registry.resolveForCommand(o1, { conversationId: "conv-1", windowId: "2" });
    registry.resolveForCommand(o2, { conversationId: "conv-2", windowId: "3" });

    const removedWhenOtherActive = registry.releaseOwner(o1, false);
    expect(removedWhenOtherActive.sort()).toEqual(["conv:conv-1:primary", "conv:conv-1:win:2"].sort());
    expect(registry.listActiveCursors().map((c) => c.ownerId)).toEqual([o2]);

    registry.resolveForCommand(o2, { conversationId: "conv-2", windowId: "4" });
    const removedWhenIdle = registry.releaseOwner(o2, true);
    expect(removedWhenIdle).toEqual(["conv:conv-2:win:4"]);
    expect(registry.listActiveCursors()).toMatchObject([
      { cursorId: "conv:conv-2:primary", windowId: null },
    ]);
  });
});
