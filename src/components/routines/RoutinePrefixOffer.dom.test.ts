// @vitest-environment happy-dom
// The Sort by prefix offer (#1442 follow-up): the banner is marked seen only
// when the sort worked or the person closed it with the x. A failed try, or a
// server without the route, leaves it. The action stays in the section menu
// and the folder menu while a [X] title remains, and a soft migration frees a
// bot whose first try had already consumed it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Routine } from "@/lib/routines";
import { ROUTINE_PREFIX_OFFER_KEY, routinePrefixOfferAnswered, settleRoutinePrefixOffer } from "@/lib/routine-folder-prefs";

const fixture = vi.hoisted(() => ({
  state: { routinesLoadState: "ready", routineFolders: {} as Record<string, string[]>, config: {} as Record<string, unknown>, webhooks: [] as unknown[] },
  dispatch: vi.fn(),
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: fixture.state, dispatch: fixture.dispatch, flushBotPatches: async () => {} }),
}));

const { RoutineFolderList } = await import("./RoutineFolders");
const { resetServerFeatures } = await import("@/lib/server-features");

const bot = { id: "bot-1", threadId: "t1", name: "Scout", title: "", description: "", notifications: false, color: "green", unread: false, messages: [] };
const routine = (id: string, name: string, folder?: string): Routine => ({
  id, name, ...(folder ? { folder } : {}), prompt: "x", target: "bot", botId: bot.id, runOn: "maus", enabled: true,
  schedule: { type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] }, durationMinutes: 5, nextRunAt: null, createdAt: 0, updatedAt: 0,
} as Routine);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const mount = async (routines: Routine[], leadingClock = false) => {
  await act(async () => { root.render(createElement(RoutineFolderList, { bot: bot as never, leadingClock, routines, runs: [], grouped: true, viewerPrincipalId: null, onOpen: () => {}, onCreateIn: () => {} })); });
  await flush();
};
const offer = () => host.querySelector("[data-routine-prefix-offer]");
const stored = () => { try { return JSON.parse(localStorage.getItem(ROUTINE_PREFIX_OFFER_KEY) ?? "{}") as Record<string, unknown>; } catch { return {}; } };

beforeEach(() => {
  setLocale("en");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetServerFeatures();
  localStorage.clear();
  fixture.dispatch.mockReset();
  fixture.state.routineFolders = {};
  fixture.state.webhooks = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const prefixed = [routine("r1", "[Reports] Morning"), routine("r2", "[Reports] Weekly"), routine("r3", "Loose")];

describe("the Sort by prefix banner", () => {
  it("returns trigger membership on Undo in the bot panel", async () => {
    const undo = { botId: bot.id, folders: ["Reports"], routines: [], triggers: { folder: "Reports", ids: ["hook"] } };
    const send = vi.fn(async (_url: string, _init: RequestInit) => json(200, { folders: [], routines: [], undo }));
    vi.stubGlobal("fetch", send);
    fixture.state.routineFolders = { [bot.id]: ["Reports"] };
    await mount([]);
    act(() => host.querySelector<HTMLButtonElement>("[data-routine-folder-more]")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-routine-folder-action="delete"]')!.click());
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-routine-folder-undo]")!.click());
    expect(JSON.parse(String(send.mock.calls.at(-1)?.[1].body))).toEqual({ action: "restore", botId: bot.id, undo });
  });

  it.each([false, true])("orders mixed folder rows by position (flat %s)", async (flat) => {
    fixture.state.routineFolders = { [bot.id]: ["Reports"] };
    fixture.state.webhooks = [{ id: "hook", name: "Invoices", botId: bot.id, enabled: true, folder: "Reports" }];
    const rows = () => [...host.querySelectorAll<HTMLElement>("[data-filed-trigger], [data-routine-id]")].map(node => node.dataset.filedTrigger ?? node.dataset.routineId);
    for (const position of ["start", "end"]) {
      localStorage.setItem("sagax.triggerFolders.position.v1", position);
      await mount([routine("r1", "Morning", "Reports")], flat);
      expect(rows()).toEqual(position === "start" ? ["hook", "r1"] : ["r1", "hook"]);
    }
    localStorage.setItem("sagax.triggerFolders.v1", "off");
    await mount([routine("r1", "Morning", "Reports")], flat);
    expect(rows()).toEqual(["r1"]);
  });

  it("lists the triggers a folder holds in the bot panel, and opens them", async () => {
    fixture.state.routineFolders = { [bot.id]: ["Reports", "Empty"] };
    const hook = { id: "hook", endpointId: "demo", name: "Invoices received", botId: bot.id, enabled: true, folder: "Reports" };
    fixture.state.webhooks = [hook, { ...hook, id: "other", botId: "bot-2" }, { ...hook, id: "owned", routineId: "r1" }];
    await mount([]);
    const section = (name: string) => host.querySelector<HTMLElement>(`[data-routine-folder-section="${name}"]`)!;
    expect(section("Reports").querySelector("[data-routine-folder-count]")?.textContent).toBe("1 trigger");
    expect(section("Reports").querySelector("[data-routine-folder-empty]")).toBeNull();
    expect([...section("Reports").querySelectorAll<HTMLElement>("[data-filed-trigger]")].map((row) => row.dataset.filedTrigger)).toEqual(["hook"]);
    expect(section("Empty").querySelector("[data-routine-folder-empty]")).not.toBeNull();
    act(() => section("Reports").querySelector<HTMLButtonElement>("[data-card-row-open]")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showRoutines", section: "webhooks", triggerId: "hook" });
  });

  it("a failed try does not consume it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(500, { error: "boom" })));
    await mount(prefixed);
    await act(async () => { (host.querySelector("[data-routine-prefix-sort]") as HTMLButtonElement).click(); });
    await flush();
    expect(routinePrefixOfferAnswered("bot-1")).toBe(false);
    expect(offer()).not.toBeNull();
  });

  it("a server without the route does not consume it, and it is back once the server is current", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "no route: POST /api/routines/folders" })));
    await mount(prefixed);
    await act(async () => { (host.querySelector("[data-routine-prefix-sort]") as HTMLButtonElement).click(); });
    await flush();
    expect(stored()).toEqual({});
    expect(routinePrefixOfferAnswered("bot-1")).toBe(false);
  });

  it("a sort that worked consumes it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { folders: ["Reports"], routines: [routine("r1", "Morning", "Reports")], undo: { botId: "bot-1", folders: [], routines: [] } })));
    await mount(prefixed);
    await act(async () => { (host.querySelector("[data-routine-prefix-sort]") as HTMLButtonElement).click(); });
    await flush();
    expect(routinePrefixOfferAnswered("bot-1")).toBe(true);
    expect(offer()).toBeNull();
    expect(host.querySelector("[data-routine-folder-undo]")).not.toBeNull();
  });

  it("closing it with the x consumes it, and the action stays in the folder menu", async () => {
    fixture.state.routineFolders = { "bot-1": ["Reports"] };
    await mount([...prefixed, routine("r4", "Done", "Reports")]);
    act(() => (host.querySelector("[aria-label='Not now']") as HTMLButtonElement).click());
    expect(routinePrefixOfferAnswered("bot-1")).toBe(true);
    expect(offer()).toBeNull();
    act(() => (host.querySelector("[data-routine-folder-more]") as HTMLButtonElement).click());
    const menu = document.querySelector("[data-routine-folder-menu=folder]");
    expect(menu?.querySelector("[data-routine-folder-action=sort-by-prefix]")?.textContent).toBe("Sort by prefix");
  });

  it("the folder menu has no such action when no title starts with [X]", async () => {
    fixture.state.routineFolders = { "bot-1": ["Reports"] };
    await mount([routine("r1", "Morning", "Reports")]);
    act(() => (host.querySelector("[data-routine-folder-more]") as HTMLButtonElement).click());
    expect(document.querySelector("[data-routine-folder-action=sort-by-prefix]")).toBeNull();
  });
});

describe("the soft migration", () => {
  it("frees a bot marked seen that still has [X] titles and no folder, once", () => {
    localStorage.setItem(ROUTINE_PREFIX_OFFER_KEY, JSON.stringify({ "bot-1": true, "bot-2": true }));
    expect(settleRoutinePrefixOffer("bot-1", { loaded: true, hasPrefixTitles: true, hasFolders: false })).toBe(false);
    // the person closes it again: it is not freed a second time
    localStorage.setItem(ROUTINE_PREFIX_OFFER_KEY, JSON.stringify({ "bot-1": true }));
    expect(settleRoutinePrefixOffer("bot-1", { loaded: true, hasPrefixTitles: true, hasFolders: false })).toBe(true);
  });

  it("leaves a bot that has folders, no [X] title, or routines not loaded yet", () => {
    localStorage.setItem(ROUTINE_PREFIX_OFFER_KEY, JSON.stringify({ a: true, b: true, c: true }));
    expect(settleRoutinePrefixOffer("a", { loaded: true, hasPrefixTitles: true, hasFolders: true })).toBe(true);
    expect(settleRoutinePrefixOffer("b", { loaded: true, hasPrefixTitles: false, hasFolders: false })).toBe(true);
    expect(settleRoutinePrefixOffer("c", { loaded: false, hasPrefixTitles: true, hasFolders: false })).toBe(true);
    // c was not judged: it is freed once its routines load
    expect(settleRoutinePrefixOffer("c", { loaded: true, hasPrefixTitles: true, hasFolders: false })).toBe(false);
  });

  it("a touched bot shows the banner again on screen", async () => {
    localStorage.setItem(ROUTINE_PREFIX_OFFER_KEY, JSON.stringify({ "bot-1": true }));
    await mount(prefixed);
    expect(offer()).not.toBeNull();
  });
});
