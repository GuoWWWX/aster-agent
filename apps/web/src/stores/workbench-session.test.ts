// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { createSinglePaneLayout, reconcileSplitLayout } from "../features/chat/workbench-split/tree.js";
import { rememberSidebarFile, readWorkbenchSession, saveWorkbenchSession } from "./workbench-session.js";

afterEach(() => localStorage.clear());

it("restores the selected tab rather than the first conversation in the refreshed list", () => {
  const layout = createSinglePaneLayout({ ids: ["a", "b"], previewId: null }, "b");
  const session = { layout, activity: "conversations" as const, conversationId: "b", projectId: "p", teamChatId: null, settingsSection: "models" as const };
  saveWorkbenchSession(session);
  const restored = readWorkbenchSession();
  expect(restored).toEqual(session);
  expect(reconcileSplitLayout(restored!.layout, ["a", "b"], restored!.conversationId)).toEqual(layout);
  expect(reconcileSplitLayout(restored!.layout, ["a"], "a")).toEqual(createSinglePaneLayout({ ids: ["a"], previewId: null }, "a"));
});

it("restores settings and discards truncated or invalid layouts", () => {
  const layout = createSinglePaneLayout({ ids: ["page:settings"], previewId: null });
  saveWorkbenchSession({ layout, activity: "settings", conversationId: null, projectId: null, teamChatId: null, settingsSection: "skills" });
  expect(readWorkbenchSession()?.settingsSection).toBe("skills");
  const key = localStorage.key(0)!;
  localStorage.setItem(key, JSON.stringify({ ...readWorkbenchSession(), layout: { ...layout, focusedPaneId: "unknown" } }));
  expect(readWorkbenchSession()).toBeNull();
  localStorage.setItem(key, "{");
  expect(readWorkbenchSession()).toBeNull();
});

it("binds the active file and split mode to the selected workspace only", () => {
  const layout = createSinglePaneLayout({ ids: ["b"], previewId: null });
  const session = { layout, activity: "conversations" as const, conversationId: "b", projectId: "p", teamChatId: null, settingsSection: "general" as const };
  saveWorkbenchSession(session);
  const file = { conversationId: "b", projectId: "p", path: "art/Ride.jsx", mode: "split" as const };
  rememberSidebarFile(file);
  expect(readWorkbenchSession()?.file).toEqual(file);
  rememberSidebarFile({ ...file, path: "../outside.jsx" });
  expect(readWorkbenchSession()?.file).toBeUndefined();
  rememberSidebarFile({ ...file, projectId: "other" });
  expect(readWorkbenchSession()?.file).toBeUndefined();
  rememberSidebarFile(undefined);
  expect(readWorkbenchSession()?.file).toBeUndefined();
});
