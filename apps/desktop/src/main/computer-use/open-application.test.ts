import { expect, it } from "vitest";
import { selectApplicationToOpen } from "./open-application.js";

const chat = { id: "22222222-2222-4222-8222-222222222222", name: "QQ" };
const music = { id: "33333333-3333-4333-8333-333333333333", name: "QQMusic" };

it("opens an exact name or shortcut and never opens a substring match", () => {
  expect(selectApplicationToOpen("qq.exe", [chat, music])).toEqual({
    ok: true, command: { action: "launch", applicationId: chat.id },
  });
  expect(selectApplicationToOpen("腾讯QQ", [{ ...chat, shortcut: "腾讯QQ" }])).toMatchObject({ ok: true });
  expect(selectApplicationToOpen("QQ", [music])).toEqual({ ok: false, code: "APPLICATION_NOT_FOUND" });
});

it("requires clarification when distinct applications have the same name", () => {
  expect(selectApplicationToOpen("QQ", [chat, { ...music, name: "QQ" }])).toEqual({
    ok: false, code: "APPLICATION_AMBIGUOUS",
  });
});
