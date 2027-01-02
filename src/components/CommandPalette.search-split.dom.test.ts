// @vitest-environment happy-dom
// #8696: in the layout whose two search chords are split (the `grok`
// layout), ⌘⇧F opens the palette on the bots alone and ⌘K's Messages end with a
// row that goes on into older messages. The default layout and every other
// keep the one palette, with no such row.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { openBotSearch, openCommandPalette, openPastChatSearch } from "@/lib/command-palette-open";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { PALETTE_RECENTS_KEY } from "@/lib/palette-commands";
import { savePositions } from "@/lib/compact-positions";
import type { Routine } from "@/lib/routines";
import { searchFilters } from "@/lib/search-appearance";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./Avatar", () => ({
  BotAvatar: (props: { bot: { id?: string }; size?: number }) => createElement("span", { "data-bot-avatar": props.bot.id, "data-size": props.size }),
  InitialsAvatar: () => createElement("span"),
}));
vi.mock("./MessageAuthor", () => ({ PersonAvatar: () => createElement("span") }));
vi.mock("@/lib/artifacts", () => ({
  useAllArtifacts: () => ({ artifacts: [
    { id: "art_fav0001", botId: "bot-scout", title: "Hello report", favorite: true },
    { id: "art_any0001", botId: "bot-moss", title: "Hello draft", favorite: false },
  ] }),
}));
vi.mock("@/lib/perspicax-org", () => ({ useOrgPeople: () => [], usePerspicaxOrg: () => null }));

const bot = (id: string, name: string) =>
  ({ id: `bot-${id}`, threadId: `t-${id}`, name, title: "", color: "green", notifications: true, unread: false, messages: [] }) as unknown as Bot;
const scout = bot("scout", "Scout");
const moss = bot("moss", "Moss");

// 30 synthetic hits, newest first, served the way GET /api/search serves them
const HITS = Array.from({ length: 30 }, (_, index) => ({
  botId: "bot-scout", name: "Scout", threadId: "t-scout", messageId: `m-${index + 1}`, role: index === 1 ? "assistant" : "user", task: "Draft", kind: "text",
  at: 1_800_000_000_000 - index * 86_400_000, snippet: `**hello** ${index + 1}`, matchStart: 2, matchLength: 5, onActivePath: true,
}));
const searches: URL[] = [];
const room = { id: "room", name: "Studio", threadId: "t-room", memberIds: [scout.id, moss.id], messages: [] };
let includeRoom = false;
// one of each kind of result for "hello", beside the hits and favorites
let everyKind = false;
const helper = {
  ...bot("helper", "Hello helper"),
  messages: [{ id: "m-file", role: "user", kind: "text", text: "", at: 42,
    attachments: [{ kind: "file", name: "hello.pdf", path: "/files/hello.pdf", mime: "application/pdf" }] }],
} as unknown as Bot;
const hall = { id: "hall", name: "Hello hall", threadId: "t-hall", memberIds: [scout.id, moss.id], messages: [] };
const weekly = { id: "weekly", name: "Hello weekly", schedule: { type: "webhook" }, prompt: "Send it", botId: scout.id } as Routine;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const { StoreProvider, useStore } = await import("@/state/store");
const { useShellNavigation } = await import("@/App.tsx-parts/useShellNavigation");
const { CommandPalette } = await import("./CommandPalette");

function Shell() {
  useShellNavigation();
  const { dispatch } = useStore();
  useEffect(() => {
    const send = dispatch as (action: Action) => void;
    send({ type: "hydrate", bots: everyKind ? [scout, moss, helper] : [scout, moss], groups: includeRoom ? [room] : everyKind ? [hall] : [], sections: [], computerControl: {} } as never);
    if (everyKind) send({ type: "routinePatched", routine: weekly } as never);
    send({ type: "configStatus", config: { language: includeRoom ? "fr" : "en", viewer: { canCreateBots: true, actorId: "pr_demo" } } } as never);
  }, [dispatch]);
  return createElement(CommandPalette, null);
}

let host: HTMLDivElement;
let root: Root;
const settle = async (ms = 0) => {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  }
};
const type = async (text: string) => {
  const input = host.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // past the palette's 150 ms debounce and the answer
  await settle(25);
};
const mount = async (layout: InterfaceLayoutId) => {
  interfaceLayoutChoice.set(layout);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
};
const rows = (prefix: string) => [...host.querySelectorAll<HTMLElement>(prefix ? `[data-palette-row^="${prefix}"]` : "[data-palette-row]")].map((row) => row.dataset.paletteRow!);
const dialog = () => host.querySelector<HTMLElement>('[role="dialog"][data-command-palette]');
const olderRow = () => host.querySelector<HTMLElement>("[data-palette-older]");

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    if (url.pathname === "/api/search") {
      searches.push(url);
      if (includeRoom) {
        const groupHit = { ...HITS[0], botId: undefined, groupId: room.id, threadId: room.threadId, name: room.name, role: "assistant", from: scout.name };
        return Promise.resolve(json({ hits: [groupHit, ...HITS.slice(0, 2)] }));
      }
      const limit = Number(url.searchParams.get("limit"));
      const before = Number(url.searchParams.get("before")) || Infinity;
      const left = HITS.filter((hit) => hit.at <= before);
      return Promise.resolve(json({ hits: left.slice(0, limit), ...(left.length > limit ? { older: left[limit - 1]!.at } : {}) }));
    }
    return Promise.resolve(json({ error: "not in this test" }, 404));
  });
  if (!("scrollIntoView" in Element.prototype)) {
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
  }
});

beforeEach(() => {
  searches.length = 0;
  localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(["bot:bot-moss", "cmd:settings"]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem(PALETTE_RECENTS_KEY);
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
});

describe("the bots search (⌘⇧F in the grok layout)", () => {
  it("lists the bots alone, under its own name, and searches names without a transcript request", async () => {
    await mount("grok");
    await act(async () => { openBotSearch(); });
    await settle();
    expect(dialog()!.dataset.paletteScope).toBe("bots");
    expect(dialog()!.getAttribute("aria-label")).toBe("Search bots");
    expect(host.querySelector<HTMLInputElement>('[role="dialog"] input')!.placeholder).toBe("Search bots…");
    expect(rows("")).toEqual(["bot:bot-scout", "bot:bot-moss"]);
    expect([...host.querySelectorAll('[role="group"]')].map((group) => group.getAttribute("aria-label"))).toEqual(["Bots"]);

    await type("mo");
    expect(rows("")).toEqual(["bot:bot-moss"]);
    await type("hello");
    expect(rows("")).toEqual([]);
    expect(host.textContent).toContain("Nothing matches “hello”");
    expect(host.textContent).not.toContain("a command such as Settings");
    expect(searches).toEqual([]);
  });

  it("⌘K from the bots search shows the whole palette instead of closing; ⌘K again closes it", async () => {
    await mount("grok");
    await act(async () => { openBotSearch(); });
    await settle();
    const chord = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })); });
    await chord();
    await settle();
    expect(dialog()!.dataset.paletteScope).toBe("all");
    expect(rows("cmd:")).toContain("cmd:settings");
    await chord();
    await settle();
    expect(dialog()).toBeNull();
  });
});

describe("the past chats search (an assigned chord in the Dots layout)", () => {
  it("asks for a search before one is typed, never that there is nothing to show", async () => {
    await mount("dots");
    await act(async () => { openPastChatSearch(); });
    await settle();
    expect(dialog()!.dataset.paletteScope).toBe("chats");
    expect(host.textContent).toContain("Type to search your past chats");
    expect(host.textContent).not.toContain("Nothing to show yet");
  });

  it("goes back to everything with ⌘K instead of closing", async () => {
    await mount("dots");
    await act(async () => { openPastChatSearch(); });
    await settle();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })); });
    await settle();
    expect(dialog()!.dataset.paletteScope).toBe("all");
    expect(rows("cmd:")).toContain("cmd:settings");
  });
});

describe("⌘K goes on into older messages (grok layout)", () => {
  it("ends Messages with a row that asks for the next page from the oldest row, keeps the palette open, and stops at the first message", async () => {
    await mount("grok");
    await act(async () => { openCommandPalette(); });
    await settle();
    expect(dialog()!.dataset.paletteScope).toBe("all");
    await type("hello");
    expect(rows("msg:t-scout")).toHaveLength(12);
    expect(olderRow()!.textContent).toContain("Search older messages");
    expect(olderRow()!.textContent).toContain("These results cover recent messages.");
    expect(searches.map((url) => url.search)).toEqual(["?q=hello&limit=12"]);

    await act(async () => { olderRow()!.click(); });
    await settle(5);
    expect(dialog()).not.toBeNull();
    expect(searches[1]!.search).toBe(`?q=hello&limit=12&before=${HITS[11]!.at}`);
    // the page repeats the row it started from: 11 new rows, none twice
    expect(rows("msg:t-scout")).toEqual(HITS.slice(0, 23).map((hit) => `msg:t-scout:${hit.messageId}`));

    await act(async () => { olderRow()!.click(); });
    await settle(5);
    expect(rows("msg:t-scout")).toHaveLength(30);
    // the first message is reached: nothing older to offer
    expect(olderRow()).toBeNull();
    expect(searches).toHaveLength(3);
  });

  it.each([
    ["a short start and a long end", "On ", "zephyr", ", send the reminders to everyone who has not paid yet"],
    ["a long start and glued punctuation", "The team scheduled the whole release for (", "zephyr", "?)"],
    ["a match at the start", "", "zephyr", " first, then zephyr again"],
    ["a match at the end", "The last thing left is ", "zephyr", ""],
  ])("leaves the cut of a preview to the layout and gives a screen reader all of it: %s", async (_case, prefix, match, suffix) => {
    const original = HITS[0]!;
    HITS[0] = { ...original, snippet: prefix + match + suffix, matchStart: prefix.length, matchLength: match.length };
    try {
      await mount("grok");
      await act(async () => { openCommandPalette(); });
      await settle();
      const rect = vi.spyOn(Element.prototype, "getBoundingClientRect");
      await type("zephyr");
      const measured = rect.mock.contexts.filter((element) => (element as Element).closest("[data-search-preview]"));
      rect.mockRestore();
      expect(measured).toEqual([]);
      const [spoken, drawn] = host.querySelector("[data-search-preview]")!.children;
      expect(spoken!.className).toBe("sr-only");
      expect(spoken!.textContent).toBe(prefix + match + suffix);
      expect(drawn!.getAttribute("aria-hidden")).toBe("true");
      // the start is cut from its far end; its last space must not go there
      expect([...drawn!.children].map((part) => part.textContent)).toEqual([prefix.replace(/ $/, "\u00a0") + "\u200E", match, suffix]);
      expect([...drawn!.children].map((part) => part.getAttribute("dir"))).toEqual(["rtl", null, null]);
      // both sides keep the browser ellipsis; plain latin start text is not
      // isolated (WebKit moves an isolate's last space to the cut edge) and
      // its left-to-right mark pins that space beside the last letter
      expect(drawn!.children[0]!.className).toContain("text-ellipsis");
      expect(drawn!.children[2]!.className).toContain("text-ellipsis");
      expect(drawn!.children[0]!.querySelector("bdi")).toBeNull();
      expect(drawn!.children[0]!.textContent!.endsWith("\u200E")).toBe(true);
    } finally {
      HITS[0] = original;
    }
  });

  it("draws no mark for a match the words hide, and cuts around its place (#11262)", async () => {
    const original = HITS[0]!;
    HITS[0] = { ...original, snippet: "\u2026multiply 2*3*4 and read the docs today", matchStart: 29, matchLength: 0 };
    try {
      await mount("grok");
      await act(async () => { openCommandPalette(); });
      await settle();
      await type("e.test");
      const [spoken, drawn] = host.querySelector("[data-search-preview]")!.children;
      expect(spoken!.textContent).toBe(HITS[0].snippet);
      expect(drawn!.querySelector("mark")).toBeNull();
      expect(drawn!.children[2]!.textContent).toBe("docs today");
      // the leading ellipsis stays at the start of the right-to-left side
      expect(drawn!.children[0]!.textContent).toBe("\u200E\u2026multiply 2*3*4 and read the\u00a0\u200E");
    } finally {
      HITS[0] = original;
    }
  });

  it("keeps the isolate on a start side written in RTL letters, so its cut stays at the start", async () => {
    const original = HITS[0]!;
    const prefix = "نص عربي طويل جدا يقص من بدايته ";
    HITS[0] = { ...original, snippet: prefix + "zephyr and after it a long trail of notes", matchStart: prefix.length, matchLength: 6 };
    try {
      await mount("grok");
      await act(async () => { openCommandPalette(); });
      await settle();
      await type("zephyr");
      const drawn = host.querySelector("[data-search-preview]")!.children[1]!;
      expect(drawn.children[0]!.getAttribute("dir")).toBe("rtl");
      expect(drawn.children[0]!.querySelector("bdi")!.getAttribute("dir")).toBe("ltr");
      expect(drawn.children[0]!.textContent).toBe(prefix.replace(/ $/, "\u00a0"));
    } finally {
      HITS[0] = original;
    }
  });

  it.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok" && id !== "claude"))("keeps the two-line message result of the %s layout", async (layout) => {
    await mount(layout);
    await act(async () => { openCommandPalette(); });
    await settle();
    await type("hello");
    const snippet = host.querySelector('[data-palette-row^="msg:"] mark')!.parentElement!;
    expect(host.querySelector("[data-search-preview]")).toBeNull();
    expect(snippet.className).toBe("line-clamp-2 pl-10 text-[12.5px] text-ink-secondary");
    expect(snippet.querySelector("mark")!.className).toBe("rounded-sm bg-accent/25 px-0.5 text-ink");
    expect(snippet.textContent).toBe(HITS[0]!.snippet);
    const original = HITS[0]!;
    HITS[0] = { ...original, matchLength: 0 };
    try {
      await type("hell");
      expect(host.querySelector('[data-palette-row^="msg:"]')!.querySelector("mark")).toBeNull();
    } finally {
      HITS[0] = original;
    }
  });

  it("draws the mascot alone on a message hit and names the role on a sent one", async () => {
    scout.title = "Reviewer";
    try {
      await mount("grok");
      await act(async () => { openCommandPalette(); });
      await settle();
      await type("hello");
      const [sent, received] = [...host.querySelectorAll<HTMLElement>('[data-palette-row^="msg:t-scout"]')];
      expect(sent!.textContent).toContain("You to Scout · Reviewer");
      expect(received!.textContent).toContain("Scout to you");
      const avatar = sent!.querySelector<HTMLElement>("[data-bot-avatar]")!;
      expect(avatar.dataset.size).toBe("32");
      expect(avatar.parentElement!.className).not.toContain("bg-ink/");
      // the icon size rule must not shrink a mascot drawn as an svg
      expect(avatar.parentElement!.className).not.toContain("[&_svg]:size-5");
    } finally {
      scout.title = "";
    }
  });

  it("finds a page that is not a favorite", async () => {
    await mount("grok");
    await act(async () => { openCommandPalette(); });
    await settle();
    await type("hello");
    expect(rows("artifact:")).toEqual(["artifact:art_fav0001", "artifact:art_any0001"]);
  });
});

describe("hiding the search filters keeps what the search finds (grok layout, #10065)", () => {
  const KINDS = ["bot:", "room:", "msg:", "artifact:", "file:", "routine:"];
  const everything = async () => {
    await act(async () => { openCommandPalette(); });
    await settle();
    await type("hello");
    for (const kind of KINDS) expect(rows(kind), kind).not.toEqual([]);
    return rows("");
  };
  beforeEach(() => { everyKind = true; });
  afterEach(() => {
    everyKind = false;
    localStorage.removeItem(searchFilters.key);
    localStorage.removeItem("sagax.searchFilters.position.v1");
  });

  it.each([
    ["Appearance", () => searchFilters.set("off")],
    ["Customize", () => savePositions({ searchFilters: "hidden" })],
  ])("finds the same rows with the filters hidden in %s", async (_where, hide) => {
    await mount("grok");
    const shown = await everything();
    expect(host.querySelector("[data-search-filter]")).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })); });
    await act(async () => { hide(); });
    expect(await everything()).toEqual(shown);
    expect(host.querySelector("[data-search-filter]")).toBeNull();
  });

  it("drops the chosen category with its hidden control", async () => {
    await mount("grok");
    const shown = await everything();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-search-filter="files"]')!.click());
    expect(rows("routine:")).toEqual([]);
    await act(async () => { searchFilters.set("off"); });
    await settle(25);
    expect(rows("")).toEqual(shown);
  });
});

describe("keyboard focus stays in the search (grok layout, #10096)", () => {
  const field = () => host.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  const press = async (key: string, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(event); });
    return event;
  };
  const open = async () => {
    await mount("grok");
    await act(async () => { openCommandPalette(); });
    await settle();
    await type("hello");
  };

  it("goes to the message box, not back to the search button, after choosing the conversation on screen", async () => {
    await mount("grok");
    const trigger = document.createElement("button");
    const editor = document.createElement("div");
    editor.dataset.tour = "composer";
    editor.innerHTML = "<textarea></textarea>";
    host.before(trigger, editor);
    try {
      trigger.focus();
      await act(async () => openCommandPalette());
      await settle();
      const row = [...host.querySelectorAll<HTMLElement>("button")].find((button) => button.querySelector('[data-bot-avatar="bot-scout"]'));
      await act(async () => row!.click());
      await settle();
      expect(dialog()).toBeNull();
      expect(document.activeElement === editor.firstElementChild).toBe(true);
    } finally { trigger.remove(); editor.remove(); }
  });

  it.each(["sidebar", "shortcut"])("returns to the %s origin after Escape from a filter", async (source) => {
    await mount("grok");
    const trigger = document.createElement(source === "sidebar" ? "button" : "textarea");
    if (source === "sidebar") trigger.dataset.sidebarSearch = "";
    host.before(trigger);
    try {
      trigger.focus();
      await act(async () => {
        if (source === "sidebar") openCommandPalette();
        else trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true }));
      });
      await settle();
      await act(async () => { host.querySelector<HTMLElement>("[data-search-filter]")!.focus(); });
      await press("Escape");
      expect(dialog()).toBeNull();
      expect(document.activeElement === trigger).toBe(true);
    } finally { trigger.remove(); }
  });

  it("wraps Tab and Shift+Tab inside the dialog", async () => {
    await open();
    expect(document.activeElement).toBe(field());
    const last = [...dialog()!.querySelectorAll("button")].at(-1)!;
    expect((await press("Tab", true)).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    expect((await press("Tab")).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field());
  });

  it.each([
    ["a filter chip", "[data-search-filter]"],
    ["a result row", "[data-palette-row]"],
    ["the dialog itself, after a click on a heading", '[role="dialog"]'],
  ])("closes on Escape from %s", async (_where, selector) => {
    await open();
    await act(async () => { host.querySelector<HTMLElement>(selector)!.focus(); });
    expect(document.activeElement).toBe(host.querySelector(selector));
    await press("Escape");
    expect(dialog()).toBeNull();
  });

  it("goes back to the field after Search older messages, whose row leaves the list", async () => {
    await open();
    for (let page = 0; page < 2; page += 1) {
      await act(async () => { olderRow()!.focus(); olderRow()!.click(); });
      await settle(5);
    }
    expect(olderRow()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok" && id !== "claude"))("leaves Tab to the browser in the %s layout", async (layout) => {
    await mount(layout);
    await act(async () => { openCommandPalette(); });
    await settle();
    expect((await press("Tab", true)).defaultPrevented).toBe(false);
    expect(dialog()!.hasAttribute("tabindex")).toBe(false);
  });
});

// Claude's window lists the kinds of things as tabs (#10941): CommandPalette.tsx-parts/TypedSearch.dom.test.ts
describe("every other layout keeps the one palette", () => {
  it("claude: its own window on the same chord, messages under Conversations, the palette's commands while typing", async () => {
    await mount("claude");
    await act(async () => { openCommandPalette(); });
    await settle();
    expect(dialog()!.hasAttribute("data-palette-typed")).toBe(true);
    await type("hello");
    expect(rows("msg:t-scout")).toHaveLength(5);
    await act(async () => { dialog()!.querySelector<HTMLElement>("[data-search-type='conversations']")!.click(); });
    expect(rows("msg:t-scout")).toHaveLength(12);
    await act(async () => { dialog()!.querySelector<HTMLElement>("[data-search-type='all']")!.click(); });
    await type("settings");
    expect(rows("cmd:")).toContain("cmd:settings");
    await act(async () => { dialog()!.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(dialog()).toBeNull();
  });

  for (const layout of INTERFACE_LAYOUT_IDS.filter((id) => id !== "grok" && id !== "claude")) {
    it(`${layout}: same rows as before, one request, no older row, favorites alone`, async () => {
      await mount(layout);
      await act(async () => { openCommandPalette(); });
      await settle();
      expect(dialog()!.dataset.paletteScope).toBe("all");
      expect(dialog()!.getAttribute("aria-label")).toBe("Command palette");
      expect(host.querySelector<HTMLInputElement>('[role="dialog"] input')!.placeholder).toBe("Search Bots, chats, settings…");
      expect(rows("cmd:")).toContain("cmd:settings");
      await type("hello");
      expect(rows("msg:t-scout")).toHaveLength(12);
      expect(olderRow()).toBeNull();
      expect(rows("artifact:")).toEqual(["artifact:art_fav0001"]);
      expect(searches.map((url) => url.search)).toEqual(["?q=hello&limit=12"]);
    });
  }
});

describe.each(["darwin", "win32"])("shell search shortcuts on %s", (platform) => {
  it.each([["k", "F"], ["л", "А"]])("switches between messages and files on %s and bots on Shift+%s", async (k, f) => {
    const mac = platform === "darwin";
    const press = async (key: string, code: string, shiftKey = false) => {
      const event = new KeyboardEvent("keydown", { key, code, shiftKey, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
      await act(async () => { document.body.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    };
    const bridge = Object.getOwnPropertyDescriptor(window, "ogb");
    Object.defineProperty(window, "ogb", { configurable: true, value: { platform } });
    try {
      await mount("grok");
      await press(k, "KeyK");
      await type("hello");
      expect(rows("artifact:")).toContain("artifact:art_any0001");
      expect(rows("msg:")).toContain("msg:t-scout:m-1");
      await act(async () => { olderRow()!.click(); });
      await settle();
      expect(rows("msg:").filter((id) => id === "msg:t-scout:m-23")).toHaveLength(1);
      await press(f, "KeyF", true);
      expect(rows("")).toEqual(["bot:bot-scout", "bot:bot-moss"]);
      await press(k, "KeyK");
      expect(dialog()?.dataset.paletteScope).toBe("all");
    } finally {
      if (bridge) Object.defineProperty(window, "ogb", bridge);
      else Reflect.deleteProperty(window, "ogb");
    }
  });
});

it("filters the current query without losing it and dates plain message previews", async () => {
  await mount("grok");
  await act(async () => { openCommandPalette(); });
  await settle();
  await type("hello");
  const chips = host.querySelectorAll<HTMLButtonElement>("[data-search-filter]");
  expect(Array.from(chips, chip => chip.textContent)).toEqual(["All", "Messages", "Bots", "Group chats", "Files", "Routines"]);
  await act(async () => chips[1]!.click());
  expect(rows("")).toEqual(rows("msg:"));
  const messages = host.querySelectorAll('[data-palette-row^="msg:"]');
  expect.soft(messages[0]?.querySelector('[data-bot-avatar="bot-scout"]')).toBeTruthy();
  expect.soft(messages[0]?.textContent).toContain("You to Scout");
  expect.soft(messages[1]?.textContent).toContain("Scout to you");
  expect(host.querySelector("time")).toBeTruthy();
  expect(host.querySelector("mark")?.textContent).toBe("hello");
  // a reply reads without its Markdown; the person's words stay as typed (#11262)
  expect(messages[1]?.textContent).not.toContain("**");
  expect(messages[0]?.querySelector("[data-search-preview] .sr-only")?.textContent).toBe("**hello** 1");
  await act(async () => chips[4]!.click());
  expect(rows("")).toEqual(["artifact:art_fav0001", "artifact:art_any0001"]);
  expect(host.querySelector("input")?.value).toBe("hello");
});

it("includes named attachments and matching routines in All and their own scopes", async () => {
  const { filteredSections } = await import("./CommandPalette.tsx-parts/SearchFilters");
  const owner = { ...scout, messages: [{ id: "m", role: "user", kind: "text", at: 42,
    attachments: [{ kind: "file", name: "Brief.pdf", path: "/files/brief.pdf", mime: "application/pdf" }] }] } as Bot;
  const routine = { id: "weekly", name: "Weekly", schedule: { type: "webhook" }, prompt: "Send a brief", botId: scout.id } as import("@/lib/routines").Routine;
  const ids = (filter: "all" | "files" | "routines") => filteredSections([], filter, "brief", [owner], [], [routine]).flatMap(section => section.items.map(item => item.id));
  expect(ids("files")).toEqual(["file:bot-scout:m:0"]);
  expect(filteredSections([], "routines", "brief", [owner], [], [routine])[0]?.items[0]?.detail).toBe("When a webhook fires · Scout");
  expect(ids("routines")).toEqual(["routine:weekly"]);
  expect(ids("all")).toEqual([...ids("files"), ...ids("routines")]);
});

it("shows the room avatar and the direction of messages in French", async () => {
  includeRoom = true;
  try {
    await mount("grok");
    await act(async () => { openCommandPalette(); });
    await settle();
    await type("hello");
    const messages = host.querySelectorAll('[data-palette-row^="msg:"]');
    expect(messages[0]?.querySelectorAll("[data-bot-avatar]")).toHaveLength(2);
    expect(messages[0]?.textContent).toContain("Scout à Studio");
    expect(messages[1]?.textContent).toContain("Toi à Scout");
    expect(messages[2]?.textContent).toContain("Scout à toi");
  } finally {
    includeRoom = false;
    setLocale("en");
  }
});

it("keeps one height while the person types in the split search alone", async () => {
  for (const [layout, fixed] of [["grok", true], ["sagax", false]] as const) {
    await mount(layout);
    await act(async () => { openCommandPalette(); });
    await settle();
    expect(dialog()!.classList.contains("sm:h-[min(560px,78vh)]")).toBe(fixed);
  }
});

it("reuses date formatters across search results without losing the year", async () => {
  const { SearchDate } = await import("./CommandPalette.tsx-parts/SearchFilters");
  const { activeLocale } = await import("@/lib/i18n");
  const year = new Date().getFullYear();
  const dates = [new Date(year, 0, 1), new Date(year, 0, 2), new Date(year - 1, 0, 3)];
  const expected = dates.map(date => date.toLocaleDateString(activeLocale(), {
    month: "short", day: "numeric", year: date.getFullYear() === year ? undefined : "numeric",
  }));
  const format = vi.spyOn(Date.prototype, "toLocaleDateString");
  try {
    expect(dates.map(date => SearchDate({ at: date.getTime() })?.props.children)).toEqual(expected);
    expect(format).not.toHaveBeenCalled();
  } finally {
    format.mockRestore();
  }
});
