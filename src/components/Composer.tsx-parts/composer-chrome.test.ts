import { describe, expect, it } from "vitest";
import { commitDraftText } from "@/lib/drafts";
import { composerTypingKey, type ComposerChromeRead } from "./composer-chrome";

const images = () => true;

function read(draftId: string, text: string, caret: number, extra: Partial<ComposerChromeRead> = {}): string {
  commitDraftText(draftId, text);
  return composerTypingKey({
    draftId,
    caret,
    group: null,
    members: [],
    channelMode: "chat",
    images,
    ...extra,
  });
}

describe("composer typing chrome key", () => {
  it("stays put while plain letters change and the caret moves", () => {
    const id = "chrome-plain";
    const first = read(id, "Can you check", 4);
    expect(read(id, "Can you check the patch", 13)).toBe(first);
    expect(read(id, "Can you check the patch", 0)).toBe(first);
  });

  it("changes when a slash menu, a mention, a goal or image support changes", () => {
    const id = "chrome-menus";
    const plain = read(id, "hello", 5);
    expect(read(id, "/se", 3)).not.toBe(plain);
    expect(read(id, "/setup ", 7)).not.toBe(read(id, "/se", 3));
    expect(read(id, "@Ad", 3)).not.toBe(plain);
    expect(read(id, "@Ad", 0)).not.toBe(read(id, "@Ad", 3));
    expect(read(id, "/goal paint the door", 18)).not.toBe(plain);
    const room = { id: "room-bot", name: "Ada" };
    const mentioned = read(id, "@Ada /status", 12, { group: { dm: false }, members: [room] });
    expect(mentioned).not.toBe(read(id, "/status", 7, { group: { dm: false }, members: [room] }));
    expect(read(id, "hello", 5, { images: () => false })).not.toBe(plain);
  });
});
