import { describe, expect, it } from "vitest";

import { replyAuthor } from "./replies";
import { isOwnMessage, roomAuthor } from "./room-authors";
import { outsideName } from "../../shared/outside-line";
import { otherAuthorName } from "./viewer";

describe("a line of a linked Telegram group", () => {
  const line = { role: "user" as const, sender: { name: "Ada (Telegram)" }, via: "telegram" as const };

  it("is never the viewer's own, whether or not a viewer is named", () => {
    expect(otherAuthorName(line, null)).toBe("Ada (Telegram)");
    expect(isOwnMessage(line, null)).toBe(false);
  });
});

describe("quoting a linked group's line", () => {
  it("names its writer, never the viewer", () => {
    expect(replyAuthor({ id: "g", role: "user", kind: "text", text: "hi", at: 1, via: "telegram", sender: { name: "Ada (Telegram)" } })).toBe("Ada (Telegram)");
  });
});

describe("the name a room shows for an outside writer", () => {
  it("keeps where the line comes from, even for a name written like an address", () => {
    const name = outsideName("sam@acme.com");
    expect(roomAuthor({ role: "user", sender: { name }, via: "telegram" } as never, null, new Map())).toMatchObject({ name: "sam acme.com (Telegram)" });
  });
});
