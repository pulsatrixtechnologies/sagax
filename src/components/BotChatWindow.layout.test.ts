// A conversation in its own window clipped the message box on Pulsatrix Light
// (#6992). That skin sets height:auto on .app-content-frame so a column inside
// the shell row can stretch past its margin. The window is the page, not that
// column: height:auto beat h-dvh, the column collapsed to the header, and the
// composer, absolute at the bottom of the collapsed card, was cut off. The
// window keeps a definite height. The frame is the stretched child, the same
// arrangement as the main shell, so the light rule still applies.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const windowSource = read("./BotChatWindow.tsx");
const styles = read("../styles.css");

describe("a bot's own window keeps the message box inside the window (#6992)", () => {
  it("does not put the light frame's height:auto on the window root", () => {
    const rootClass = windowSource.match(/data-bot-chat-window=\{botId\}[\s\S]*?className="([^"]+)"/)?.[1] ?? "";
    const tokens = rootClass.split(/\s+/);
    expect(tokens).toContain("h-dvh");
    expect(tokens).toContain("min-h-0");
    expect(tokens).toContain("bot-chat-window");
    expect(tokens).not.toContain("app-content-frame");
  });

  it("stretches the existing frame inside that window, and leaves the light rule in place", () => {
    expect(windowSource).toMatch(/className="app-content-frame [^"]*\bh-full\b[^"]*\bflex-1\b/);
    const frame = styles.slice(
      styles.indexOf('[data-skin="pulsatrix-light"] .app-content-frame,\n[data-skin="pulsatrix-light"] .app-docked-panel {'),
      styles.indexOf('[data-skin="pulsatrix-light"] .app-content-frame {'),
    );
    expect(frame).toContain("height: auto;");
  });
});
