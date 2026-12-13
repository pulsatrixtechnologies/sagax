import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("gives phone replies the row and keeps both kinds of action bar below the text", () => {
  // An invisible flex sibling still takes width, and touch actions stay visible in direct chats.
  const css = read("../styles.css");
  const phone = css.match(/@media \(max-width: 767\.98px\) \{\s*\[data-transcript-viewport\][^]*?\n\}/)?.[0] ?? "";
  // Bot exchanges have a separate scroll pane and a timestamp beside each bubble.
  expect(phone).toContain("[data-exchange-chrome] [data-chat-bubble]");
  expect(phone).toContain("[data-chat-bubble]");
  expect(phone).toContain("max-width: 100%");
  expect(phone).toContain("max-width: min(88%, calc(100% - 44px))");
  expect(phone).toContain(":is([data-message-bar], [data-room-message-bar])");
  expect(phone).toContain("flex-direction: column");
  expect(phone).toContain("order: 1");
});
