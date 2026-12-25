import { describe, expect, it } from "vitest";
import { initialState, reducer, type AppState, type Bot, type Group } from "./store";

const bot = { id: "maya", name: "Maya", threadId: "t-maya", title: "", description: "", unread: false, messages: [], color: "green" } as unknown as Bot;
const dm = { id: "dm", name: "dm", threadId: "t-dm", peopleDm: true, humanIds: ["pr_me", "pr_ada"], memberIds: [], unread: false, messages: [], createdAt: 1, bulletin: "" } as unknown as Group;
const room = { ...dm, id: "ops", name: "Ops", threadId: "t-ops", peopleDm: false, humanIds: ["pr_me", "pr_ada"] } as unknown as Group;
const base: AppState = { ...initialState, bots: [bot], groups: [dm, room], config: { ...initialState.config, viewer: { principalId: "pr_me" } } as AppState["config"] };

describe("person panel in the right slot", () => {
  it("opens for a person and closes bot settings, the computer and app settings", () => {
    const opened = reducer({ ...base, settingsOpen: true, computerOpen: true, appSettingsOpen: true }, { type: "openPersonPanel", personId: "pr_ada" });
    expect(opened).toMatchObject({ personPanelId: "pr_ada", settingsOpen: false, computerOpen: false, appSettingsOpen: false });
    expect(reducer(opened, { type: "openPersonPanel", personId: null }).personPanelId).toBeNull();
  });

  it("gives way to bot settings or the computer when they open", () => {
    const opened = reducer(base, { type: "openPersonPanel", personId: "pr_ada" });
    expect(reducer(opened, { type: "toggleSettings", open: true }).personPanelId).toBeNull();
    expect(reducer(opened, { type: "toggleComputer", open: true }).personPanelId).toBeNull();
  });

  it("follows the selection like the bot panel: a person's conversation shows them, a bot its own panel", () => {
    const withBotPanel = { ...base, settingsOpen: true };
    expect(reducer(withBotPanel, { type: "select", id: "dm" })).toMatchObject({ personPanelId: "pr_ada", settingsOpen: false });
    const withPerson = reducer(base, { type: "openPersonPanel", personId: "pr_ada" });
    expect(reducer(withPerson, { type: "select", id: "maya" })).toMatchObject({ personPanelId: null, settingsOpen: true });
    expect(reducer(withPerson, { type: "select", id: "ops" })).toMatchObject({ personPanelId: null, settingsOpen: true });
    // no panel open: selecting opens nothing
    expect(reducer(base, { type: "select", id: "dm" })).toMatchObject({ personPanelId: null, settingsOpen: false });
  });

  it("opens a memory record in the same slot and leaves it when another panel opens", () => {
    const opened = reducer({ ...base, settingsOpen: true, personPanelId: "pr_ada", memoryManagerOpen: true }, { type: "openMemoryRecord", id: "people/ada-example" });
    expect(opened).toMatchObject({ memoryRecordId: "people/ada-example", settingsOpen: false, personPanelId: null, memoryManagerOpen: true });
    expect(reducer(opened, { type: "toggleInspector", open: true }).memoryRecordId).toBeNull();
    expect(reducer(opened, { type: "openPersonPanel", personId: "pr_ada" }).memoryRecordId).toBeNull();
    expect(reducer(opened, { type: "select", id: "maya" }).memoryRecordId).toBe("people/ada-example");
    expect(reducer(opened, { type: "openMemoryRecord", id: null }).memoryRecordId).toBeNull();
  });

  it("opens a record at the fact a chip under a reply names, and any other open names none (#8324)", () => {
    const atFact = reducer(base, { type: "openMemoryRecord", id: "people/ada-example", mark: "a1b2" });
    expect(atFact).toMatchObject({ memoryRecordId: "people/ada-example", memoryRecordMark: "a1b2" });
    // the same chip again changes nothing; another fact of the same record does
    expect(reducer(atFact, { type: "openMemoryRecord", id: "people/ada-example", mark: "a1b2" })).toBe(atFact);
    expect(reducer(atFact, { type: "openMemoryRecord", id: "people/ada-example", mark: "c3d4" }).memoryRecordMark).toBe("c3d4");
    // an open from the Memory page carries no fact: the earlier one is not kept
    expect(reducer(atFact, { type: "openMemoryRecord", id: "companies/acme-furniture" })).toMatchObject({ memoryRecordId: "companies/acme-furniture", memoryRecordMark: null });
  });
});
