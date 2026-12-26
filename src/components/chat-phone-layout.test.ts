import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("gives phone replies the row and keeps both kinds of action bar below the text", () => {
  // An invisible flex sibling still takes width, and touch actions stay visible in direct chats.
  const css = read("../styles.css");
  const phone = css.match(/@media \(max-width: 767\.98px\) \{\s*\[data-transcript-viewport\][^]*?\n\}/)?.[0] ?? "";
  // the row under the message is a touch screen's too, at any width (#10177)
  const under = css.match(/@media \(max-width: 767\.98px\), \(hover: none\), \(pointer: coarse\) \{[^]*?\n\}/)?.[0] ?? "";
  // Bot exchanges have a separate scroll pane and a timestamp beside each bubble.
  expect(phone).toContain("[data-exchange-chrome] [data-chat-bubble]");
  expect(phone).toContain("[data-chat-bubble]");
  expect(phone).toContain("max-width: 100%");
  expect(phone).toContain("max-width: min(88%, calc(100% - 44px))");
  expect(under).toContain(":is([data-message-bar], [data-room-message-bar])");
  expect(under).toContain("flex-direction: column");
  expect(under).toContain("order: 1");
});

it.each([
  ["./ChatView.tsx-parts/ChatViewShell.tsx", "composerDock.pad"],
  ["./GroupView.tsx-parts/GroupRoomTranscriptPane.tsx", "composerDockPad"],
])("keeps scroll targets clear of the floating controls in %s", (path, pad) => {
  // Content padding alone cannot keep a focused message above the composer,
  // nor above the card the composer floats over the transcript (#8533).
  const viewport = read(path).split('data-transcript-viewport=""')[1]?.split(">")[0];
  expect(viewport).toContain("scrollPaddingTop:");
  expect(viewport).toContain(`scrollPaddingBottom: \`calc(\${${pad}} + \${waitingOverlay.height}px)\``);
});

it("lets wide content shrink beside the message actions (#10748)", () => {
  const bubble = read("../styles.css").split("\n[data-transcript-viewport] [data-chat-bubble] {")[1]?.split("}")[0];
  expect(bubble).toContain("min-width: 0;");
});
