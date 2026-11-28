import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setScreenPanelOpen } from "@/lib/screen-panel";
import { screenPlaceForWatch, WatchScreenButton } from "./WatchScreenButton";
import type { Message } from "@/state/store";

afterEach(() => setScreenPanelOpen(false));

const activity = (id: string, name: string, ok?: boolean): Message => ({
  id,
  role: "bot",
  kind: "activity",
  at: 1,
  tool: { name, ...(ok === undefined ? {} : { ok }) },
} as Message);

describe("WatchScreenButton", () => {
  it("maps a live tool place to the Screen panel tab", () => {
    expect(screenPlaceForWatch("browser")).toBe("browser");
    expect(screenPlaceForWatch("vm")).toBe("vm");
    expect(screenPlaceForWatch("cloud")).toBe("vm");
    expect(screenPlaceForWatch("local")).toBe("vm");
  });

  it("offers Watch only while a running tool uses the bot's screen and the panel is closed", () => {
    const working = (tool: string, busy = true, place: "cloud" | "auto" | "browser" = "cloud", ok?: boolean) => {
      const messages = [
        { id: "ask", role: "user", kind: "text", at: 1, text: "Check the site" } as Message,
        activity("tool", tool, ok),
      ];
      const liveTools = busy ? new Set(["tool"]) : new Set<string>();
      return renderToStaticMarkup(createElement(WatchScreenButton, { messages, liveTools, place }));
    };
    const watch = (markup: string) => markup.match(/<button[^>]*data-testid="watch-screen"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(watch(working("mcp__computer__click"))).toContain(">Watch<");
    expect(watch(working("mcp__browser__browser_snapshot", true, "auto"))).toContain(">Watch<");
    expect(watch(working("mcp__computer__click", false))).toBe("");
    expect(watch(working("Bash"))).toBe("");
    expect(watch(working("screenshot", true, "auto"))).toBe("");
    expect(watch(working("mcp__browser__browser_snapshot", true, "cloud", true))).toBe("");

    setScreenPanelOpen(true);
    expect(watch(working("mcp__computer__click"))).toBe("");
  });
});
