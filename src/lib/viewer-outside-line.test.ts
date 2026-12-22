import { describe, expect, it } from "vitest";

import { isOwnMessage } from "./room-authors";
import { otherAuthorName } from "./viewer";

describe("a line of a linked Telegram group", () => {
  const line = { role: "user" as const, sender: { name: "Ada (Telegram)" }, via: "telegram" as const };

  it("is never the viewer's own, whether or not a viewer is named", () => {
    expect(otherAuthorName(line, null)).toBe("Ada (Telegram)");
    expect(isOwnMessage(line, null)).toBe(false);
  });
});
