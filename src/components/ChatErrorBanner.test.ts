import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ChatErrorBanner, ChatNotice, ChatReconnectBanner } from "./ChatErrorBanner";
import { connectionNotices } from "@/lib/notification-preferences";

const source = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("ChatReconnectBanner", () => {
  it("leaves the outage to the window's connection notice while those are on (#2013)", () => {
    connectionNotices.set(true);
    expect(renderToStaticMarkup(createElement(ChatReconnectBanner, {
      connected: false, everConnected: true, disconnectedAt: Date.now() - 1_000,
    }))).toBe("");
  });

  it("shows a calm reconnecting line only during a short post-connect outage, with connection notices off", () => {
    connectionNotices.set(false);
    expect(renderToStaticMarkup(createElement(ChatReconnectBanner, {
      connected: true, everConnected: true, disconnectedAt: null,
    }))).toBe("");
    expect(renderToStaticMarkup(createElement(ChatReconnectBanner, {
      connected: false, everConnected: false, disconnectedAt: Date.now(),
    }))).toBe("");
    const markup = renderToStaticMarkup(createElement(ChatReconnectBanner, {
      connected: false, everConnected: true, disconnectedAt: Date.now() - 1_000,
    }));
    expect(markup).toContain('role="status"');
    expect(markup).toContain("data-chat-reconnecting");
    expect(markup).toContain("Reconnecting");
    expect(markup).not.toContain("role=\"alert\"");
    connectionNotices.set(true);
  });

  it("is mounted in the chat and the room", () => {
    expect([source("components/ChatView.tsx"), source("components/ChatView.tsx-parts/ChatViewBanners.tsx")].join("\n")).toContain("<ChatReconnectBanner");
    expect(source("components/GroupView.tsx")).toContain("<ChatReconnectBanner");
  });
});

describe("ChatErrorBanner", () => {
  it("renders nothing when there is no error", () => {
    expect(renderToStaticMarkup(createElement(ChatErrorBanner, { message: null, onDismiss: () => undefined }))).toBe("");
  });

  it("announces the error and offers a dismiss control", () => {
    const onDismiss = vi.fn();
    const markup = renderToStaticMarkup(createElement(ChatErrorBanner, { message: "Clipboard has no image", onDismiss }));
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Clipboard has no image");
    expect(markup).toContain('aria-label="Dismiss"');
    expect(markup).toContain('type="button"');
    // the banner's calm skin (#2789): panel and ink with a danger border
    expect(markup).toContain("border-danger/40");
  });

  it("reads a machine's words as one plain line and keeps them under Details", () => {
    const markup = renderToStaticMarkup(createElement(ChatErrorBanner, { message: "502 Bad Gateway", onDismiss: () => undefined }));
    expect(markup).toContain("Something went wrong on the other end. Try again.");
    expect(markup).toContain("<details");
    expect(markup).toContain(">Details</summary>");
    expect(markup).toContain("502 Bad Gateway");
  });

  it("shows a sentence as it is, with nothing to expand", () => {
    const markup = renderToStaticMarkup(createElement(ChatErrorBanner, { message: "Clipboard has no image", onDismiss: () => undefined }));
    expect(markup).not.toContain("<details");
  });

  it("wraps a long message instead of widening the banner", () => {
    const markup = renderToStaticMarkup(createElement(ChatErrorBanner, { message: "Failed to fetch", onDismiss: () => undefined }));
    expect(markup).toContain('class="min-w-0 flex-1 break-words"');
  });

  it("is the banner both the chat and the room render", () => {
    const chat = [source("components/ChatView.tsx"), source("components/ChatView.tsx-parts/ChatViewBanners.tsx")].join("\n");
    expect(chat).toContain("<ChatErrorBanner");
    expect(chat).toMatch(/message=\{state\.error(?: \?\? null)?\}/);
    expect(chat).toContain('dispatch({ type: "error", message: null })');
    const room = source("components/GroupView.tsx");
    expect(room).toContain("<ChatErrorBanner");
    expect(room).toMatch(/message=\{state\.error(?: \?\? null)?\}/);
    expect(room).toContain('dispatch({ type: "error", message: null })');
    const store = source("state/store.tsx");
    expect(store).toContain("useChatErrorClear(state.error, clearChatError)");
    expect(store).not.toContain('setTimeout(() => rawDispatch({ type: "error", message: null }), 6000)');
  });
});

describe("ChatNotice", () => {
  const markup = (notice: Parameters<typeof ChatNotice>[0]["notice"]) => renderToStaticMarkup(createElement(ChatNotice, { notice }));

  it("says which reference no longer resolves", () => {
    expect(markup(null)).toBe("");
    expect(markup({ kind: "thread-gone", botName: null })).toContain("That thread is no longer here.");
    expect(markup({ kind: "thread-gone", botName: "Ada" })).toContain("That thread is no longer here. Showing Ada instead.");
    expect(markup({ kind: "bot-gone", botName: null })).toContain("That bot is no longer here.");
    expect(markup({ kind: "bot-gone", botName: null })).toContain('role="status"');
  });

  it("says why a pressed Steer left pictures queued", () => {
    const text = markup({ kind: "steer-images", botName: null });
    expect(text).toContain("Pictures can&#x27;t be steered into this bot&#x27;s running turn. Your message will be sent as the next turn.");
    expect(text).toContain('role="status"');
  });

  it("shows in the room as well as the chat", () => {
    expect([source("components/ChatView.tsx"), source("components/ChatView.tsx-parts/ChatViewBanners.tsx")].join("\n")).toMatch(/<ChatNotice notice=\{state\.notice(?: as never)?\} \/>/);
    expect(source("components/GroupView.tsx")).toMatch(/<ChatNotice notice=\{state\.notice(?: as never)?\} \/>/);
    for (const file of ["components/ChatView.tsx-parts/ChatViewBanners.tsx", "components/GroupView.tsx", "App.tsx-parts/ShellLayout.tsx"]) {
      expect(source(file), file).toContain("<ChatStandingNotice notice={state.standingNotice} />");
    }
  });
});

// 2026-10-22 (owner): no "Showing saved messages" banner with an X over the chat.
describe("no saved-messages banner", () => {
  it("neither the chat nor a room draws it", async () => {
    const banners = await import("./ChatErrorBanner");
    expect("SavedMessagesNotice" in banners).toBe(false);
    for (const file of ["components/ChatView.tsx", "components/ChatView.tsx-parts/ChatViewBanners.tsx", "components/GroupView.tsx", "components/ChatErrorBanner.tsx"]) {
      expect(source(file), file).not.toContain("chat.savedMessages");
    }
  });
});
