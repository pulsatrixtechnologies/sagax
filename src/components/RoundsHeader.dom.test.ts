// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the `rounds` top, Claude
// Duet's three round buttons, each a piece Sagax already has. The menu opens
// the bot list; the middle round is the open conversation's bot with the dot
// of its state, read from the mascot's state, and opens its panel exactly as
// the chat header's pill does; the last round is the account menu.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botPillActions } from "./BotHeaderPill";
import { BotEditorStore, initialState, type Action, type AppState, type Bot } from "@/state/store";
import { setLocale, t } from "@/lib/i18n";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { RoundsHeader, roundsPresence } = await import("./RoundsHeader");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (patch: Partial<Bot> = {}): Bot => ({
  id: "nova", threadId: "t-nova", name: "Nova", title: "Chief of staff", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];
let opened: number;

async function draw(state: Partial<AppState>, botId: string | null = "nova") {
  const value = {
    state: { ...initialState, connected: true, hydrated: true, config: { profile: { name: "Sample Person" } }, ...state } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  await act(async () => {
    root.render(createElement(BotEditorStore, { value: value as never, children: createElement(RoundsHeader, { botId: botId ?? undefined, botListOpen: false, onOpenBotList: () => { opened += 1; } }) }));
  });
}

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  opened = 0;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

const menu = () => container.querySelector<HTMLButtonElement>("[data-rounds-menu]")!;
const presence = () => container.querySelector<HTMLButtonElement>("[data-rounds-presence]");
const dot = () => container.querySelector<HTMLElement>("[data-rounds-presence-dot]");

describe("the rounds top", () => {
  it("draws three rounds: the menu, the bot, the account", async () => {
    await draw({ bots: [bot()], selectedId: "nova" });
    const header = container.querySelector("[data-rounds-header]")!;
    expect(header).not.toBeNull();
    expect(menu().getAttribute("aria-label")).toBe(t("app.openBotList"));
    expect(presence()!.getAttribute("aria-label")).toContain("Nova");
    expect(header.querySelector("[data-rounds-account] button")).not.toBeNull();
    // the window still moves by its top, every round opted out
    expect(header.className).toContain("window-drag");
    expect(menu().className).toContain("window-no-drag");
  });

  it("the menu opens the bot list", async () => {
    await draw({ bots: [bot()] });
    await act(async () => { menu().click(); });
    expect(opened).toBe(1);
  });

  it("the bot round opens and closes the panel with the header pill's own actions", async () => {
    await draw({ bots: [bot()], selectedId: "nova" });
    await act(async () => { presence()!.click(); });
    expect(dispatched).toEqual(botPillActions(false));
    dispatched = [];
    await draw({ bots: [bot()], selectedId: "nova", settingsOpen: true });
    expect(presence()!.getAttribute("aria-expanded")).toBe("true");
    await act(async () => { presence()!.click(); });
    expect(dispatched).toEqual(botPillActions(true));
  });

  it("a section's panel gives the panel back to the main chat first, as the pill does", async () => {
    await draw({ bots: [bot()], selectedId: "nova", settingsOpen: true, panelOwner: { kind: "bot", botId: "iris" } as never });
    await act(async () => { presence()!.click(); });
    expect(dispatched).toEqual([{ type: "toggleSettings", open: true, owner: null }]);
  });

  it("in a room, or with no conversation open, the middle round stays empty", async () => {
    await draw({ bots: [bot()] }, null);
    expect(presence()).toBeNull();
    expect(menu()).not.toBeNull();
    expect(container.querySelector("[data-rounds-account] button")).not.toBeNull();
  });
});

describe("the bot's dot reads the mascot's state", () => {
  it("waiting on the person, at work, or there", async () => {
    expect(roundsPresence(bot({ activity: "waiting-on-you" } as Partial<Bot>))).toEqual({ tone: "warning", label: t("sidebar.preview.waiting") });
    expect(roundsPresence(bot({ busy: true }))).toEqual({ tone: "accent", label: t("chat.activity.working") });
    expect(roundsPresence(bot())).toEqual({ tone: "success", label: t("presence.online") });
    await draw({ bots: [bot({ busy: true })], selectedId: "nova" });
    expect(dot()!.getAttribute("data-rounds-presence-dot")).toBe("accent");
    expect(presence()!.getAttribute("title")).toBe(`Nova · ${t("chat.activity.working")}`);
  });
});

it.each([[390, 844], [320, 700]])("keeps the account menu below the round inside a %ipx window", async (width, height) => {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
  await draw({ bots: [bot()] });
  const trigger = container.querySelector<HTMLButtonElement>("[data-rounds-account] button[aria-haspopup]")!;
  const anchor = new DOMRect(width - 70, 52, 44, 44);
  vi.spyOn(trigger.parentElement!, "getBoundingClientRect").mockReturnValue(anchor);
  await act(async () => { trigger.click(); });
  const panel = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  Object.defineProperties(panel, { offsetWidth: { value: 228 }, scrollHeight: { value: 305 } });
  window.dispatchEvent(new Event("resize"));
  expect(panel.parentElement).toBe(document.body);
  const left = parseFloat(panel.style.left);
  const top = parseFloat(panel.style.top);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left + panel.offsetWidth).toBeLessThanOrEqual(width);
  expect(top).toBeGreaterThanOrEqual(anchor.bottom);
  expect(top + panel.scrollHeight).toBeLessThanOrEqual(height);
});

async function openAccount() {
  await draw({ bots: [bot()] });
  const trigger = container.querySelector<HTMLButtonElement>("[data-rounds-account] button[aria-haspopup]")!;
  await act(async () => { trigger.click(); });
  return { trigger, panel: document.getElementById(trigger.getAttribute("aria-controls")!)! };
}

describe.each([[390, 844], [320, 700]])("account submenus at %i x %i", (width, height) => {
  it.each(["usage", "sidebar-view", "help"])("fits %s and returns focus on Escape", async (key) => {
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("innerHeight", height);
    const { panel } = await openAccount();
    const row = panel.querySelector<HTMLButtonElement>(`[data-menu-key="${key}"]`)!;
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(width - 230, 350, 215, 44));
    await act(async () => { row.click(); });
    const level = document.querySelector<HTMLElement>(`[data-submenu="${key}"]`)!;
    expect(level).toBeTruthy();
    Object.defineProperties(level, { offsetWidth: { value: 250 }, offsetHeight: { value: 200 } });
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(parseFloat(level.style.left)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(level.style.left) + level.offsetWidth).toBeLessThanOrEqual(width);
    expect(parseFloat(level.style.top)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(level.style.top) + level.offsetHeight).toBeLessThanOrEqual(height);
    const item = level.querySelector("button")!;
    item.focus();
    await act(async () => { item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(level.isConnected).toBe(false);
    expect(document.activeElement === row).toBe(true);
  });
});

it("keeps 44px button targets in the separate account submenu portal", async () => {
  const { panel } = await openAccount();
  await act(async () => { panel.querySelector<HTMLButtonElement>('[data-menu-key="help"]')!.click(); });
  const level = document.querySelector('[data-submenu="help"]');
  expect(level?.classList.contains("[&_button]:min-h-11")).toBe(true);
  expect(level?.classList.contains("[&_button]:min-w-11")).toBe(true);
});

// A touch tap as a browser sends it: pointerdown, frames pass, pointerup,
// then the compatibility mousedown (which moves focus) and the click.
async function tapOutside(target: HTMLElement, takesFocus: boolean) {
  const send = (event: Event) => act(async () => { target.dispatchEvent(event); });
  const frame = () => act(async () => { await new Promise(requestAnimationFrame); });
  await send(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
  await frame();
  await send(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
  await frame();
  await act(async () => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    if (takesFocus) target.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  });
  await send(new MouseEvent("click", { bubbles: true }));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}

it("returns focus to the account round after an outside tap on empty space", async () => {
  const { trigger } = await openAccount();
  await tapOutside(container, false);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement === trigger).toBe(true);
});

it("leaves focus on another control tapped outside the account menu", async () => {
  const { trigger } = await openAccount();
  const other = document.createElement("button");
  container.append(other);
  await tapOutside(other, true);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement === other).toBe(true);
});

it.each(["pointercancel", "pointerup"])("returns focus when a press ends with %s and no click", async (end) => {
  const { trigger } = await openAccount();
  await act(async () => { container.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })); });
  await act(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    container.dispatchEvent(new PointerEvent(end, { bubbles: true, pointerType: "touch" }));
    await new Promise((done) => setTimeout(done, 400));
  });
  expect(document.activeElement === trigger).toBe(true);
});
