import { describe, expect, it } from "vitest";

import { replyAuthor } from "./replies";
import { isOwnMessage, roomAuthor } from "./room-authors";
import { otherAuthorName } from "./viewer";

describe("a line of a linked Telegram group", () => {
  const line = { role: "outside" as const, sender: { name: "Telegram · Ada" } };

  it("is never the viewer's own, whether or not a viewer is named", () => {
    expect(otherAuthorName(line, null)).toBe("Telegram · Ada");
    expect(isOwnMessage(line, null)).toBe(false);
  });
});

describe("quoting a linked group's line", () => {
  it("names its writer, never the viewer", () => {
    expect(replyAuthor({ id: "g", role: "outside", kind: "text", text: "hi", at: 1, sender: { name: "Telegram · Ada" } })).toBe("Telegram · Ada");
  });
});

describe("the name a room shows for an outside writer", () => {
  it("keeps where the line comes from, even for a name written like an address", () => {
    const name = "Telegram · sam\uff20acme.com";
    expect(roomAuthor({ role: "outside", sender: { name: "sam@acme.com" } }, null, new Map())).toMatchObject({ name });
  });
});
