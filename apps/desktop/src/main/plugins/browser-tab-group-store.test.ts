import { agentErrorSchema } from "@agent/protocol";
import { describe, expect, it } from "vitest";

import { BrowserTabGroupNotFoundError, BrowserTabGroupStore } from "./browser-tab-group-store.js";

const CONV_A = "00000000-0000-4000-8000-000000000001";
const CONV_B = "00000000-0000-4000-8000-000000000002";
const PROJ_1 = "00000000-0000-4000-8000-000000000010";
const TAB_1 = "00000000-0000-4000-8000-000000000101";
const TAB_2 = "00000000-0000-4000-8000-000000000102";
const TAB_3 = "00000000-0000-4000-8000-000000000103";

describe("BrowserTabGroupStore", () => {
  it("cycles palette colors, joins by title on open, and supports moving or ungrouping tabs", () => {
    const store = new BrowserTabGroupStore("browser_control");

    const empty = store.createGroup({ conversationId: CONV_A, projectId: PROJ_1, title: "预留组" });
    expect(empty.color).toBe("blue");
    expect(empty.tabIds).toEqual([]);

    const joined = store.resolveOrCreateForOpen({
      browserId: TAB_1,
      conversationId: CONV_A,
      groupColor: "purple",
      groupTitle: "调研组",
      projectId: PROJ_1,
    });
    expect(joined).toMatchObject({ color: "purple", tabIds: [TAB_1], title: "调研组" });

    const autoJoined = store.resolveOrCreateForOpen({
      browserId: TAB_2,
      conversationId: CONV_A,
      groupTitle: "调研组",
      projectId: PROJ_1,
    });
    expect(autoJoined?.groupId).toBe(joined?.groupId);
    expect(autoJoined?.tabIds).toEqual([TAB_1, TAB_2]);

    const secondGroup = store.createGroup({
      conversationId: CONV_A,
      projectId: PROJ_1,
      tabIds: [TAB_3],
      title: "次要组",
    });
    expect(secondGroup.tabIds).toEqual([TAB_3]);

    // Moving TAB_3 into joined prunes secondGroup because it becomes empty.
    const moved = store.assignTabs({
      conversationId: CONV_A,
      groupId: joined!.groupId,
      projectId: PROJ_1,
      tabIds: [TAB_3],
    });
    expect(moved?.tabIds).toEqual([TAB_1, TAB_2, TAB_3]);
    expect(store.listGroups(CONV_A, PROJ_1).map((group) => group.groupId)).toEqual([
      empty.groupId,
      joined!.groupId,
    ]);

    // Explicitly ungrouping all tabs removes joined cleanly while preserving empty group created empty.
    store.assignTabs({
      conversationId: CONV_A,
      groupId: null,
      projectId: PROJ_1,
      tabIds: [TAB_1, TAB_2, TAB_3],
    });
    expect(store.getGroupIdForTab(TAB_1)).toBeUndefined();
    expect(store.listGroups(CONV_A, PROJ_1).map((group) => group.groupId)).toEqual([empty.groupId]);
  });

  it("prunes only groups emptied by dead tabs, enforces ownership isolation, and emits ARTIFACT_NOT_FOUND", () => {
    const store = new BrowserTabGroupStore("local_browser_control");
    const explicitEmpty = store.createGroup({ conversationId: CONV_A, projectId: PROJ_1, title: "空分组" });
    const populated = store.createGroup({
      color: "orange",
      conversationId: CONV_A,
      projectId: PROJ_1,
      tabIds: ["ext:T1", "ext:T2"],
      title: "活跃分组",
    });

    const changed = store.pruneDeadTabs(CONV_A, PROJ_1, new Set(["ext:T1"]));
    expect(changed).toBe(true);
    expect(store.getGroup(CONV_A, PROJ_1, populated.groupId).tabIds).toEqual(["ext:T1"]);
    expect(store.getGroup(CONV_A, PROJ_1, explicitEmpty.groupId).tabIds).toEqual([]);

    // Removing the last live tab drops populated, leaving explicitEmpty untouched.
    expect(store.pruneDeadTabs(CONV_A, PROJ_1, new Set())).toBe(true);
    expect(store.listGroups(CONV_A, PROJ_1).map((g) => g.groupId)).toEqual([explicitEmpty.groupId]);

    expect(() => store.getGroup(CONV_B, PROJ_1, explicitEmpty.groupId)).toThrow(BrowserTabGroupNotFoundError);
    try {
      store.getGroup(CONV_B, PROJ_1, explicitEmpty.groupId);
    } catch (error) {
      expect(error).toBeInstanceOf(BrowserTabGroupNotFoundError);
      const parsed = agentErrorSchema.safeParse({
        code: (error as BrowserTabGroupNotFoundError).code,
        id: (error as BrowserTabGroupNotFoundError).id,
        message: (error as BrowserTabGroupNotFoundError).message,
        retryable: (error as BrowserTabGroupNotFoundError).retryable,
      });
      expect(parsed.success).toBe(true);
      expect((error as BrowserTabGroupNotFoundError).code).toBe("ARTIFACT_NOT_FOUND");
      expect((error as BrowserTabGroupNotFoundError).message).toContain('local_browser_control(action="list")');
    }
  });
});
