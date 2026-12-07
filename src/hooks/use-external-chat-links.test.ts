import type { EffectCallback } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialState, type Action, type AppState, type Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ effects: [] as EffectCallback[], link: null as string | null, showThreads: true }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    fixture.link ??= typeof initial === "function" ? (initial as () => string | null)() : null;
    return [fixture.link, (next: string | null) => { fixture.link = next; }];
  },
  useEffect: (effect: EffectCallback) => { fixture.effects.push(effect); },
}));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => fixture.showThreads }));
const opened = vi.hoisted(() => ({ calls: [] as unknown[], api: [] as string[] }));
vi.mock("@/lib/open-page", () => ({ openPage: async (...args: unknown[]) => { opened.calls.push(args); return "window"; } }));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: async (path: string) => {
    opened.api.push(path);
    if (path === "/api/pages/Rk3_x-9QpZ") return { page: { id: "Rk3_x-9QpZ", botId: "scout", threadId: "scout-main", title: "Sales report" } };
    throw new Error("gone");
  },
}));

import { useExternalChatLinks } from "./use-external-chat-links";

const scout: Bot = {
  id: "scout", threadId: "scout-main", name: "Scout", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "fake", model: "test" },
  tasks: [{ threadId: "scout-main", title: "Main", createdAt: 1 }],
};
const loading: AppState = { ...initialState, bots: [], selectedId: "" };
const loaded: AppState = { ...initialState, bots: [scout], selectedId: "scout", hydrated: true };

/** One render: run its effects in order, as React would after commit. */
function render(state: AppState, dispatch: (action: Action) => void) {
  fixture.effects = [];
  useExternalChatLinks(state, dispatch);
  return fixture.effects.map((effect) => effect());
}

afterEach(() => { vi.unstubAllGlobals(); fixture.effects = []; fixture.link = null; fixture.showThreads = true; });

describe("useExternalChatLinks", () => {
  it("opens an installed app's link in the app's own window, and nothing else changes (#6601)", async () => {
    let deliver: ((link: string) => void) | undefined;
    vi.stubGlobal("window", { ogb: { onChatLink: (cb: (link: string) => void) => { deliver = cb; return () => {}; } } });
    const dispatch = vi.fn();
    opened.calls.length = 0;
    opened.api.length = 0;
    render(loaded, dispatch);
    deliver!("sagax://page/Rk3_x-9QpZ");
    render(loaded, dispatch);
    await vi.waitFor(() => expect(opened.calls).toHaveLength(1));
    expect(opened.api).toEqual(["/api/pages/Rk3_x-9QpZ"]);
    expect(opened.calls[0]).toEqual([{ pageId: "Rk3_x-9QpZ", botId: "scout", threadId: "scout-main", title: "Sales report" }, "window"]);
    expect(dispatch).not.toHaveBeenCalled();
    expect(fixture.link).toBeNull();
  });

  it("opens the window of an app that is gone, where the page's own words say so (#6602)", async () => {
    const { openInstalledApp } = await import("./use-external-chat-links");
    opened.calls.length = 0;
    expect(await openInstalledApp("GoneApp123")).toBe(true);
    expect(opened.calls).toEqual([[{ pageId: "GoneApp123", botId: "GoneApp123", threadId: "", title: "" }, "window"]]);
  });

  it("opens an app whose link waited through the sign-in, once signed in (#6602)", async () => {
    const kept = new Map([["sagax.appLink", JSON.stringify({ link: "sagax://page/Rk3_x-9QpZ", at: Date.now() })]]);
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
    vi.stubGlobal("window", { ogb: { onChatLink: () => () => {} } });
    opened.calls.length = 0;
    const dispatch = vi.fn();
    render(loaded, dispatch);
    await vi.waitFor(() => expect(opened.calls).toHaveLength(1));
    expect(opened.calls[0]).toEqual([{ pageId: "Rk3_x-9QpZ", botId: "scout", threadId: "scout-main", title: "Sales report" }, "window"]);
    expect(kept.size).toBe(0);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("holds a link that arrives at launch until the bots have loaded, then opens it once", () => {
    let deliver: ((link: string) => void) | undefined;
    const unsubscribe = vi.fn();
    vi.stubGlobal("window", { ogb: { onChatLink: (cb: (link: string) => void) => { deliver = cb; return unsubscribe; } } });
    const dispatch = vi.fn();

    const [cleanup] = render(loading, dispatch);
    expect(cleanup).toBe(unsubscribe);
    deliver!("sagax://bot/scout");
    render(loading, dispatch);
    expect(dispatch).not.toHaveBeenCalled();

    render(loaded, dispatch);
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      { type: "select", id: "scout" },
      // a link shows what it names, never a fresh topic over it (#763)
      { type: "freshTopic", botId: "scout", threadId: null, keepAsked: true },
      { type: "revealThread", threadId: "scout-main" },
    ]);
    expect(fixture.link).toBeNull();

    dispatch.mockClear();
    render(loaded, dispatch);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("closes Settings and the shortcuts list so the linked chat is not left behind them", () => {
    vi.stubGlobal("window", {});
    fixture.link = "sagax://bot/scout";
    const dispatch = vi.fn();
    render({ ...loaded, appSettingsOpen: true, shortcutsOpen: true, newBotOpen: true }, dispatch);
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      { type: "toggleAppSettings", open: false },
      { type: "toggleShortcuts", open: false },
      { type: "select", id: "scout" },
      { type: "freshTopic", botId: "scout", threadId: null, keepAsked: true },
      { type: "revealThread", threadId: "scout-main" },
    ]);
  });

  it("opens a bot's link as its row would: at its main thread while threads are hidden", () => {
    vi.stubGlobal("window", {});
    fixture.link = "sagax://bot/scout";
    fixture.showThreads = false;
    const dispatch = vi.fn();
    const left = { ...scout, threadId: "scout-report", mainThreadId: "scout-main",
      tasks: [...scout.tasks!, { threadId: "scout-report", title: "Report", createdAt: 2, unread: true, routineRunId: "run-1" }] };
    render({ ...loaded, bots: [left] }, dispatch);
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      { type: "switchTask", botId: "scout", threadId: "scout-main" },
      { type: "freshTopic", botId: "scout", threadId: null },
      { type: "freshTopic", botId: "scout", threadId: null, keepAsked: true },
      { type: "revealThread", threadId: "scout-main" },
    ]);
  });

  it("does nothing without the desktop bridge", () => {
    vi.stubGlobal("window", {});
    const dispatch = vi.fn();
    expect(render(loaded, dispatch)).toEqual([undefined, undefined]);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
