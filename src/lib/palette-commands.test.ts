import { beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "./i18n";
import {
  buildPaletteSections,
  latestGoalRun,
  loadPaletteRecents,
  paletteCategoryLabel,
  PALETTE_GROUP_ORDER,
  PALETTE_OLDER_ROW,
  PALETTE_RECENTS_KEY,
  rememberPaletteRecent,
  type PaletteContext,
} from "./palette-commands";
import type { Bot, Group, Message } from "@/state/store";

const bot = (id: string, name: string, title?: string) => ({ id, name, title }) as unknown as Bot;
const room = (id: string, name: string, messages: Message[] = []) =>
  ({ id, name, threadId: `t-${id}`, messages }) as unknown as Group;

function context(overrides: Partial<PaletteContext> = {}): PaletteContext {
  return {
    bots: [bot("b1", "Momo", "Support"), bot("b2", "Moss")],
    groups: [room("g1", "Launch room")],
    query: "",
    messageHits: [],
    recents: [],
    isMac: true,
    desktop: true,
    canCreateBots: true,
    advanced: true,
    ...overrides,
  };
}

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

beforeEach(() => {
  setLocale("en");
});

describe("buildPaletteSections", () => {
  it("lists every bot's favorite artifacts under Pages, the bot's name beside each", () => {
    const sections = buildPaletteSections(context({ artifacts: [
      { id: "art_cpu0001", botId: "b2", title: "CPU load", favorite: true },
      { id: "art_tix0001", botId: "b1", title: "Open tickets", favorite: false },
      { id: "art_gone001", botId: "hidden", title: "Gone bot", favorite: true },
    ] }));
    expect(sections.map((section) => section.group)).toEqual(["conversations", "bots", "artifacts", "navigation", "settings", "help"]);
    const artifacts = sections.find((section) => section.group === "artifacts")!;
    // The heading reads "Pages" on purpose (D-20261210-009): what a bot makes
    // is a page, and the command palette group uses that word. The rows stay
    // the favorites of the bots this viewer sees, the bot's name beside each.
    // The old expectation "Artifacts" is what broke this test after that rename.
    expect(artifacts.label).toBe("Pages");
    expect(artifacts.items).toEqual([expect.objectContaining({ id: "artifact:art_cpu0001", label: "CPU load", detail: "Moss", action: { kind: "artifact", botId: "b2", artifactId: "art_cpu0001", title: "CPU load" } })]);
    const searched = buildPaletteSections(context({ query: "cpu", artifacts: [{ id: "art_cpu0001", botId: "b2", title: "CPU load", favorite: true }] }));
    expect(searched.find((section) => section.group === "artifacts")?.items.map((item) => item.id)).toEqual(["artifact:art_cpu0001"]);
  });

  it("lists the groups in the fixed order with no query", () => {
    const sections = buildPaletteSections(context());
    expect(sections.map((section) => section.group)).toEqual(["conversations", "bots", "navigation", "settings", "help"]);
    const order = sections.map((section) => PALETTE_GROUP_ORDER.indexOf(section.group));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("puts recent items first and takes them out of their own group", () => {
    const sections = buildPaletteSections(context({ recents: ["settings:appearance", "bot:b2", "gone:item"] }));
    expect(sections[0]!.group).toBe("recent");
    expect(sections[0]!.items.map((item) => item.id)).toEqual(["settings:appearance", "bot:b2"]);
    const bots = sections.find((section) => section.group === "bots")!;
    expect(bots.items.map((item) => item.id)).toEqual(["bot:b1"]);
    expect(paletteCategoryLabel(sections[0]!.items[0]!)).toBe("Settings: Appearance");
  });

  it("gives the first nine bots their roster shortcut and commands theirs", () => {
    const sections = buildPaletteSections(context({ isMac: false }));
    const bots = sections.find((section) => section.group === "bots")!;
    expect(bots.items.map((item) => item.shortcut)).toEqual([["Ctrl", "1"], ["Ctrl", "2"]]);
    const nav = sections.find((section) => section.group === "navigation")!;
    expect(nav.items[0]).toMatchObject({ id: "cmd:newConversation", shortcut: ["Ctrl", "N"] });
  });

  it("keeps the groups while searching, fuzzy and accent-folded", () => {
    const sections = buildPaletteSections(context({ query: "mom" }));
    expect(sections.map((section) => section.group)).toEqual(["bots"]);
    const searched = buildPaletteSections(context({ query: "kbd", recents: ["help:shortcuts"] }));
    // no query-less Recent group while searching
    expect(searched.map((section) => section.group)).toEqual(["help"]);
    expect(searched[0]!.items[0]!.id).toBe("help:shortcuts");
    setLocale("fr");
    const french = buildPaletteSections(context({ query: "reglages" }));
    expect(french.find((section) => section.group === "settings")?.label).toBe("Réglages");
  });

  it("shows transcript hits under Messages only for a query", () => {
    // The palette now checks that the hit still has a visible owner.
    const hit = { botId: "b1", name: "Momo", threadId: "t1", messageId: "m1", snippet: "hello", matchStart: 0, matchLength: 5 } as never;
    expect(buildPaletteSections(context({ messageHits: [hit] })).some((s) => s.group === "messages")).toBe(false);
    const sections = buildPaletteSections(context({ query: "hello", messageHits: [hit] }));
    expect(sections.map((section) => section.group)).toEqual(["messages"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(buildPaletteSections(context({ query: "zzzzqqq" }))).toEqual([]);
  });

  it("leaves out what the person cannot use here", () => {
    const ids = buildPaletteSections(context({ canCreateBots: false, advanced: false, desktop: false }))
      .flatMap((section) => section.items.map((item) => item.id));
    expect(ids).not.toContain("cmd:newBot");
    expect(ids).not.toContain("cmd:connectApps");
    expect(ids).not.toContain("settings:updates");
    const settings = buildPaletteSections(context({ desktop: false })).find((s) => s.group === "settings")!;
    expect(settings.items[0]!.shortcut).toBeUndefined();
  });

  // #10223: in the sidebar, and "Projects" found nothing here
  it("finds Projects, in both languages, only while they are on", () => {
    const found = (query: string, projects: boolean) => buildPaletteSections(context({ query, projects }))
      .flatMap((section) => section.items).find((item) => item.id === "cmd:projects");
    expect(found("Projects", true)).toMatchObject({ group: "navigation", label: "Projects", action: { kind: "projects" } });
    expect(found("Projects", false)).toBeUndefined();
    setLocale("fr");
    expect(found("projets", true)?.label).toBe("Projets");
  });

  it("keeps Routines and Team map beside My profile (#6129, #6476)", () => {
    const ids = buildPaletteSections(context({}))
      .flatMap((section) => section.items.map((item) => item.id));
    expect(ids).toEqual(expect.arrayContaining(["cmd:routines", "cmd:teamMap", "cmd:myProfile"]));
    const nav = buildPaletteSections(context({})).find((section) => section.group === "navigation")!;
    expect(nav.items.find((item) => item.id === "cmd:myProfile")).toMatchObject({ label: "My profile", detail: "Sidebar", action: { kind: "myProfile" } });
    setLocale("fr");
    try {
      expect(buildPaletteSections(context({ query: "profil" })).flatMap((section) => section.items).find((item) => item.id === "cmd:myProfile")?.label).toBe("Mon profil");
    } finally {
      setLocale("en");
    }
  });

  it("offers the current bot's settings", () => {
    const settings = buildPaletteSections(context({ currentBotId: "b1" })).find((s) => s.group === "settings")!;
    expect(settings.items.at(-1)).toMatchObject({ label: "Momo settings", action: { kind: "botSettings", botId: "b1" } });
  });

  it("puts a second-line hint on action rows (#5986)", () => {
    const items = buildPaletteSections(context({ currentBotId: "b1" })).flatMap((section) => section.items);
    expect(items.find((item) => item.id === "cmd:newConversation")).toMatchObject({ detail: "Sidebar" });
    expect(items.find((item) => item.id === "cmd:connectApps")).toMatchObject({ detail: "Search across plugins and skills" });
    expect(items.find((item) => item.id === "help:shortcuts")).toMatchObject({ detail: "Help" });
    expect(items.find((item) => item.id === "cmd:botSettings")).toMatchObject({ detail: "Current Bot" });
    expect(items.find((item) => item.id === "cmd:settings")).toMatchObject({ detail: "Settings" });
    // bots keep their role in detail
    expect(items.find((item) => item.id === "bot:b1")).toMatchObject({ detail: "Support" });
  });
});

describe("Goal group", () => {
  const goalMessage = (status: string) =>
    ({ id: "goal-1", kind: "goal.run", goalRun: { status, goal: "Ship it" } }) as unknown as Message;

  it("only starts a goal when the channel has none yet", () => {
    const sections = buildPaletteSections(context({ goal: { groupId: "g1", threadId: "t-g1" } }));
    const goal = sections.find((section) => section.group === "goal")!;
    expect(goal.items.map((item) => item.id)).toEqual(["goal:start"]);
  });

  it("adds status for the newest card and stop while it works", () => {
    const working = room("g1", "Launch", [goalMessage("completed"), goalMessage("working")]);
    const latest = latestGoalRun(working);
    expect(latest).toEqual({ messageId: "goal-1", status: "working", goal: "Ship it" });
    const goal = buildPaletteSections(context({ goal: { groupId: "g1", threadId: "t-g1", latest } }))
      .find((section) => section.group === "goal")!;
    expect(goal.items.map((item) => item.id)).toEqual(["goal:start", "goal:status", "goal:stop"]);
    const done = buildPaletteSections(context({ goal: { groupId: "g1", threadId: "t-g1", latest: { ...latest!, status: "completed" } } }))
      .find((section) => section.group === "goal")!;
    expect(done.items.map((item) => item.id)).toEqual(["goal:start", "goal:status"]);
  });

  it("is absent outside a channel", () => {
    expect(buildPaletteSections(context()).some((section) => section.group === "goal")).toBe(false);
  });
});

describe("palette recents", () => {
  it("keeps the newest five, without duplicates or one-off rows", () => {
    const store = memoryStore();
    for (const id of ["a", "b", "c", "d", "e", "f", "c"]) rememberPaletteRecent(id, store);
    expect(loadPaletteRecents(store)).toEqual(["c", "f", "e", "d", "b"]);
    rememberPaletteRecent("msg:t1:m1", store);
    rememberPaletteRecent("goal:stop", store);
    expect(loadPaletteRecents(store)[0]).toBe("c");
  });

  it("survives broken or missing storage", () => {
    const store = memoryStore();
    store.data.set(PALETTE_RECENTS_KEY, "{not json");
    expect(loadPaletteRecents(store)).toEqual([]);
    expect(loadPaletteRecents(null)).toEqual([]);
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(loadPaletteRecents(throwing)).toEqual([]);
    // the open palette still shows it; nothing is kept for next time
    expect(rememberPaletteRecent("a", throwing)).toEqual(["a"]);
  });
});

// 2026-10-28: Security, Vault, Models and Voice are pages of their own; the
// palette opens each one, and finds it by the words of what moved there.
describe("Settings pages in the palette", () => {
  it("opens Security, Vault, Models and Voice", () => {
    const items = buildPaletteSections(context()).flatMap((section) => section.items);
    const settingsTargets = items.filter((item) => item.action.kind === "settings" && "section" in item.action).map((item) => (item.action as { section: string }).section);
    for (const section of ["account", "security", "credentials", "engines", "voice"]) expect(settingsTargets, section).toContain(section);
    const label = (section: string) => items.find((item) => item.action.kind === "settings" && (item.action as { section?: string }).section === section)?.label;
    expect(label("security")).toBe("Security");
    expect(label("credentials")).toBe("Vault");
    expect(label("engines")).toBe("Models");
    expect(label("voice")).toBe("Voice");
  });

  it.each([["coffre", "credentials"], ["vault", "credentials"], ["sécurité", "security"], ["micro", "voice"]])("finds %s on its page", (query, section) => {
    const items = buildPaletteSections(context({ query })).flatMap((entry) => entry.items);
    expect(items.some((item) => item.action.kind === "settings" && (item.action as { section?: string }).section === section)).toBe(true);
  });
});

// #8696: what the layout whose two search chords are split asks of the rows.
// Each option is off unless the palette passes it, so every other layout
// builds the sections it built before.
describe("the split search's options", () => {
  const hit = { botId: "b1", name: "Momo", threadId: "t1", messageId: "m1", role: "user", kind: "text", at: 1, snippet: "hello", matchStart: 0, matchLength: 5, onActivePath: true };
  const pages = [
    { id: "art_fav0001", botId: "b1", title: "Monthly report", favorite: true },
    { id: "art_any0001", botId: "b2", title: "Monthly draft", favorite: false },
  ];

  it("scope bots: the bots alone, with or without a query, and nothing else", () => {
    const all = buildPaletteSections(context({ scope: "bots", recents: ["bot:b2", "cmd:settings"], artifacts: pages }));
    expect(all.map((section) => section.group)).toEqual(["bots"]);
    expect(all[0]!.items.map((item) => item.id)).toEqual(["bot:b1", "bot:b2"]);
    const found = buildPaletteSections(context({ scope: "bots", query: "moss", messageHits: [hit], olderMessages: true, artifacts: pages }));
    expect(found.map((section) => section.group)).toEqual(["bots"]);
    expect(found[0]!.items.map((item) => item.id)).toEqual(["bot:b2"]);
    expect(buildPaletteSections(context({ scope: "bots", query: "settings" }))).toEqual([]);
  });

  it("lists past messages alone when searching past chats, never a command or a bot", () => {
    expect(buildPaletteSections(context({ scope: "chats", recents: ["bot:b2", "cmd:settings"] }))).toEqual([]);
    const found = buildPaletteSections(context({ scope: "chats", query: "settings", messageHits: [hit], olderMessages: true }));
    expect(found.map((section) => section.group)).toEqual(["messages"]);
    expect(found[0]!.items.at(-1)!.action).toEqual({ kind: "olderMessages" });
  });

  it("everyArtifact: a query finds a page that is not a favorite; without a query the favorites alone", () => {
    const ids = (overrides: Partial<PaletteContext>) =>
      buildPaletteSections(context({ artifacts: pages, ...overrides })).find((section) => section.group === "artifacts")?.items.map((item) => item.id);
    expect(ids({ query: "monthly", everyArtifact: true })).toEqual(["artifact:art_fav0001", "artifact:art_any0001"]);
    expect(ids({ everyArtifact: true })).toEqual(["artifact:art_fav0001"]);
    // off (every other layout): the favorites alone, as before
    expect(ids({ query: "monthly" })).toEqual(["artifact:art_fav0001"]);
  });

  it("olderMessages: one last row under Messages goes on into older messages, and Recent never keeps it", () => {
    const messages = (overrides: Partial<PaletteContext>) =>
      buildPaletteSections(context({ query: "hello", messageHits: [hit], ...overrides })).find((section) => section.group === "messages")!.items;
    const rows = messages({ olderMessages: true });
    expect(rows.map((item) => item.id)).toEqual(["msg:t1:m1", PALETTE_OLDER_ROW]);
    expect(rows[1]).toMatchObject({ label: "Search older messages", detail: "These results cover recent messages.", action: { kind: "olderMessages" } });
    expect(messages({}).map((item) => item.id)).toEqual(["msg:t1:m1"]);
    const store = memoryStore();
    expect(rememberPaletteRecent(PALETTE_OLDER_ROW, store)).toEqual([]);
  });
});
