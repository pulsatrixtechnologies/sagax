// A split-view section's panel (AppState.panelOwner): its pill opens that
// bot's or group's panel without touching the main chat, one panel at a time.
import { describe, expect, it } from "vitest";
import { initialState, reducer, type AppState, type Bot } from "./store";

const bot = (id: string) => ({ id, name: id, threadId: `t-${id}`, title: "", description: "", unread: false, messages: [], color: "green" } as unknown as Bot);
const base: AppState = { ...initialState, bots: [bot("main"), bot("side")], groups: [{ id: "crew", name: "Crew" } as never], selectedId: "main" };
const owner = { botId: "side", leafId: "pane-1" };

describe("the bot panel opened from a split-view section", () => {
  it("opens that bot's panel and leaves the main chat's selection alone", () => {
    const opened = reducer(base, { type: "toggleSettings", open: true, owner });
    expect(opened).toMatchObject({ settingsOpen: true, selectedId: "main", panelOwner: owner });
  });

  it("is one panel: the main chat's pill takes it back, another section's takes it over", () => {
    const opened = reducer({ ...base, settingsOpen: true }, { type: "toggleSettings", open: true, owner });
    expect(opened.panelOwner).toEqual(owner);
    const main = reducer(opened, { type: "toggleSettings", open: true, owner: null });
    expect(main).toMatchObject({ settingsOpen: true, panelOwner: null, selectedId: "main" });
    const other = reducer(opened, { type: "toggleSettings", open: true, owner: { botId: "main", leafId: "pane-2" } });
    expect(other.panelOwner).toEqual({ botId: "main", leafId: "pane-2" });
  });

  it("keeps its owner across its own tabs, and lets go once it closes", () => {
    const opened = reducer(base, { type: "toggleSettings", open: true, owner });
    const computer = reducer(opened, { type: "toggleComputer", open: true });
    expect(computer).toMatchObject({ computerOpen: true, settingsOpen: false, panelOwner: owner });
    const back = reducer(computer, { type: "toggleSettings", open: true });
    expect(back.panelOwner).toEqual(owner);
    const closed = reducer(reducer(back, { type: "toggleSettings", open: false }), { type: "toggleComputer", open: false });
    expect(closed.panelOwner).toBeNull();
    // another panel in the slot closes it too
    expect(reducer(opened, { type: "openPersonPanel", personId: "pr_x" }).panelOwner).toBeNull();
  });

  it("gives the panel back to the main chat for a link that names another bot", () => {
    const opened = reducer(base, { type: "toggleSettings", open: true, owner });
    const linked = reducer(opened, { type: "toggleSettings", open: true, botId: "main" });
    expect(linked).toMatchObject({ panelOwner: null, selectedId: "main", settingsOpen: true });
    const same = reducer(opened, { type: "toggleSettings", open: true, botId: "side" });
    expect(same).toMatchObject({ panelOwner: owner, selectedId: "main" });
  });

  it("opens a group section's panel the same way, and only for a group that exists", () => {
    const crew = { groupId: "crew", leafId: "pane-3" };
    const opened = reducer(reducer(base, { type: "toggleSettings", open: true, owner }), { type: "toggleSettings", open: true, owner: crew });
    expect(opened).toMatchObject({ settingsOpen: true, selectedId: "main", panelOwner: crew });
    // a link that names a bot gives the panel back to the main chat
    expect(reducer(opened, { type: "toggleSettings", open: true, botId: "main" }).panelOwner).toBeNull();
    expect(reducer(base, { type: "toggleSettings", open: true, owner: { groupId: "gone", leafId: "pane-3" } })).toBe(base);
  });

  it("opens from the profile without leaving it or inventing a panel owner (M-20261207-047)", () => {
    const profile = { ...base, activeView: "profile" as const };
    const botPanel = reducer(profile, { type: "toggleSettings", open: true, botId: "side" });
    expect(botPanel).toMatchObject({ activeView: "profile", settingsOpen: true, selectedId: "side", panelOwner: null });
    const routine = reducer(profile, { type: "openBotActivity", botId: "side", itemId: "routine:r1" });
    expect(routine).toMatchObject({
      activeView: "profile", settingsOpen: true, selectedId: "side", panelOwner: null,
      botActivityTarget: { botId: "side", itemId: "routine:r1" },
    });
    const withRooms = {
      ...routine,
      groups: [...base.groups, { id: "dm", name: "DM", dm: true } as never, { id: "person", name: "Person", peopleDm: true } as never],
    };
    const room = reducer(withRooms, { type: "toggleSettings", open: true, groupId: "crew" });
    expect(room).toMatchObject({
      activeView: "profile", settingsOpen: true, selectedId: "crew", panelOwner: null,
      botActivityTarget: { botId: "side", itemId: "routine:r1" },
    });
    expect(reducer(withRooms, { type: "toggleSettings", open: true, groupId: "gone" })).toBe(withRooms);
    expect(reducer(withRooms, { type: "toggleSettings", open: true, groupId: "dm" })).toBe(withRooms);
    expect(reducer(withRooms, { type: "toggleSettings", open: true, groupId: "person" })).toBe(withRooms);
    const goneBot = reducer(profile, { type: "openBotActivity", botId: "missing", itemId: "routine:r1" });
    expect(goneBot.settingsOpen).toBe(false);
    expect(goneBot.botActivityTarget).toEqual({ botId: "missing", itemId: "routine:r1" });
    expect(reducer(profile, { type: "openBotActivity", botId: "missing", itemId: "thread:t1" })).toBe(profile);
  });

  it("opens a wider-scope routine whose bot is not listed, without adding the bot or the routine", () => {
    const routine = { id: "r-team", name: "Team brief", botId: "other", canEdit: false, canRun: false, redacted: true } as never;
    const next = reducer(base, { type: "openBotActivity", botId: "other", itemId: "routine:r-team", routine, runs: [] });
    expect(next.settingsOpen).toBe(true);
    expect(next.selectedId).toBe("other");
    expect(next.panelOwner).toBeNull();
    expect(next.bots.some((item) => item.id === "other")).toBe(false);
    expect(next.routines).toBe(base.routines);
    expect(next.botActivityTarget).toMatchObject({ botId: "other", itemId: "routine:r-team", routine });
  });
});
