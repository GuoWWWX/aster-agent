import { describe, expect, it, vi } from "vitest";
import { DisplayFrames } from "./display-frames.js";

function setup() {
  const display = { displayId: "7", physicalBounds: { x: -1600, y: 0, width: 1600, height: 900 } };
  const users = ["甲", "乙"].map((conversationId) => ({ conversationId, ownerId: "conv:" + conversationId }));
  const captureFrame = vi.fn(() => Promise.resolve("data:image/jpeg;base64,QQ=="));
  const feed = new DisplayFrames(() => display, () => users, () => users.map(({ ownerId, conversationId }) => ({
    ownerId, cursorId: ownerId, label: conversationId, style: "cobalt_classic", color: "#0055aa",
  })), { captureFrame });
  return { feed, users, captureFrame };
}

describe("shared display frames", () => {
  it("only captures for an active participant or the full tab and maps physical cursor positions", async () => {
    const { feed, captureFrame, users } = setup();
    const input = { conversationIds: ["甲"], full: false };
    expect(await feed.read({ conversationIds: ["无关"], full: false })).toBeNull();
    expect(captureFrame).not.toHaveBeenCalled();
    feed.track({ cursorId: "conv:甲", screenX: -800, screenY: 450, pulse: false, visible: true });
    feed.track({ cursorId: "conv:乙", screenX: 100, screenY: 40, pulse: false, visible: true });
    const frame = await feed.read(input);
    expect(captureFrame).toHaveBeenCalledWith("7", false, undefined);
    expect(frame?.cursors).toMatchObject([{ label: "甲", x: 0.5, y: 0.5 }, { label: "乙" }]);
    expect(frame?.cursors[1]).not.toHaveProperty("x");
    users.shift();
    expect(await feed.read(input)).toBeNull();
    expect((await feed.read({ full: true, conversationIds: [] }))?.conversationIds).toEqual(["乙"]);
    expect(captureFrame).toHaveBeenLastCalledWith("7", true, undefined);
  });

  it("shows manual connections in one watching transcript and switches to the actual participant", async () => {
    const { feed, users } = setup();
    const first = users.shift()!;
    users.pop();
    const input = { conversationIds: ["乙", "甲"], full: false };
    expect(await feed.read(input)).toMatchObject({ idleConversationId: "乙", conversationIds: [] });
    users.push(first);
    expect(await feed.read(input)).toMatchObject({ idleConversationId: undefined, conversationIds: ["甲"] });
  });

  it("discards a capture if the last watching run leaves or the display detaches", async () => {
    const { feed, users } = setup();
    const result = feed.read({ full: false, conversationIds: ["甲"] });
    users.shift();
    expect(await result).toBeNull();
    const { captureFrame } = setup();
    const active = { displayId: "2", physicalBounds: { x: 0, y: 0, width: 500, height: 350 } };
    const current = vi.fn<() => typeof active | null>(() => active);
    const source = new DisplayFrames(current, () => [], () => [], { captureFrame });
    const reading = source.read({ full: true, conversationIds: [] });
    current.mockReturnValue(null);
    expect(await reading).toBeNull();
  });
});
