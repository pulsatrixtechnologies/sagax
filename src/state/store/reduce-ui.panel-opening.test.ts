// M-20261216-012, lot L1a: a link that names a section pins the bot panel on
// Activity (the Library-first switch must not move it), and the pill's round
// trip carries the tab a fresh opening recorded through rememberBotPanel.
import { describe, expect, it } from "vitest";
import { initialState, type AppState, type Bot } from "@/state/store";
import { reducer } from "./reducer";

const bot = { id: "pepper", name: "Pepper", threadId: "t-pepper", title: "", description: "", unread: false, messages: [], color: "green" } as unknown as Bot;
const base: AppState = { ...initialState, bots: [bot], selectedId: "pepper" };

describe("bot panel opening tab", () => {
  it("a named section link pins the panel on Activity", () => {
    const opened = reducer(base, { type: "toggleSettings", open: true, section: "details" });
    expect(opened.botPanelTab).toEqual({ botId: "pepper", tab: "activity" });
  });

  it("rememberBotPanel keeps the tab a fresh opening recorded, through the pill", () => {
    // The panel records its opening tab in the store (BotSettingsDialog syncs
    // it); rememberBotPanel then carries it across the pill's round trip.
    const opened = reducer(base, { type: "toggleSettings", open: true });
    const onLibrary = reducer(opened, { type: "pickBotPanelTab", botId: "pepper", tab: "library" });
    const closed = reducer(onLibrary, { type: "rememberBotPanel" });
    const shut = reducer(closed, { type: "toggleSettings", open: false });
    const reopened = reducer(shut, { type: "restoreBotPanel" });
    expect(reopened.botPanelTab).toEqual({ botId: "pepper", tab: "library" });
    expect(reopened.botPanelRestored).toBe(true);
  });
});