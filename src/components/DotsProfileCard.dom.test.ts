// @vitest-environment happy-dom
// Interface presets, lot D5c (M-20261217-036, #8359): under the Dots layout
// (`panel: "card"`) the bot's panel is the profile card: the bot's face, name
// and state, Call, its computers, its recent work and its Library, each the
// piece the panel already has. A click outside closes it, one inside does
// not. The default layout keeps the column. Its computers and its recent work
// are the panel's sections, so they follow the botPanelSections zone of the
// Customize mode and of Settings > Bot panel layout (D-20261127-004): what
// the person hid there stays hidden in the card, in the order they chose.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, AppState } from "@/state/store";
import type { UiCustomizeApi } from "./ui-customize/UiCustomizeMode";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { editBotFixture } from "@/gallery/edit-bot-api";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host_ = vi.hoisted(() => ({ platform: "other" }));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: host_.platform }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen = null; onerror = null; onmessage = null;
  constructor(readonly url: string) {}
  close() {} addEventListener() {} removeEventListener() {}
}

let active = false;
const fixture = editBotFixture(false);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const { StoreProvider, useStore } = await import("@/state/store");
const { BotSettingsDialog } = await import("./BotSettingsDialog");
const { UiCustomizeProvider, useUiCustomize } = await import("./ui-customize");

let send: ((action: Action) => void) | null = null;
let now: AppState | null = null;
let customize: UiCustomizeApi | null = null;
function Shell() {
  customize = useUiCustomize();
  const { state, dispatch } = useStore();
  send = dispatch as (action: Action) => void;
  now = state;
  const { bot, neighbours } = fixture;
  useEffect(() => {
    send!({ type: "hydrate", bots: [active ? { ...bot, busy: true, tasks: [{ title: "Measure", threadId: bot.threadId, busy: true }, { threadId: "weekly", routineRunId: "weekly", busy: true }] } : bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    send!({ type: "select", id: bot.id } as never);
    send!({ type: "toggleSettings", open: true });
    if (active) send!({ type: "routinesHydrated", routines: [{ id: "weekly", botId: bot.id, name: "Inventory", canEdit: true, enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] } }], runs: [] } as never);
  }, []);
  const current = state.bots.find((candidate) => candidate.id === bot.id);
  return current ? createElement("div", null, createElement("button", { type: "button", "data-outside": "" }, "outside"), createElement(BotSettingsDialog, { bot: current })) : null;
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const card = () => host.querySelector<HTMLElement>("[data-dots-profile-card], [data-dots-work-card]");
const showWork = async () => {
  await act(async () => send!({ type: "toggleSettings", open: true, dotsWork: true }));
  await settle();
};
const press = async (node: Element) => { await act(async () => { node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); }); };

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    if (active && url.pathname === "/api/me/desktop-bridge") return Promise.resolve(json({
      connected: true, desktops: [], devices: [
        { key: "here", name: "Here", current: true, kind: "computer", access: "never", desktopId: "here" },
        { key: "desk", name: "Studio", current: false, kind: "computer", access: "ask", desktopId: "desk" },
      ],
    }));
    if (active && url.pathname.endsWith("/reach-me")) return Promise.resolve(json({
      settings: { channels: [] }, channels: { sms: { ready: true } },
    }));
    if (url.pathname.endsWith("/task-list") && url.searchParams.has("work")) return Promise.resolve(json({ work: active ? [{ threadId: fixture.bot.threadId, id: "one", title: "Measure", failedAt: 2, steps: [
      { step: 1, at: 1, label: "Read", status: "done" }, { step: 2, at: 2, label: "Missing file", status: "failed" },
    ] }] : [] }));
    if (url.pathname.endsWith("/task-list")) return Promise.resolve(json({ tasks: [{ id: "task-1", botId: fixture.bot.id, title: "Weekly tickets", state: "doing", createdAt: 1, updatedAt: 2 }] }));
    return Promise.resolve(fixture.answer(url.pathname) ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
beforeEach(() => { localStorage.clear(); resetUiLayoutStoreForTests(); host_.platform = "other"; });
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  active = false;
  send = null;
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
});

const render = async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(UiCustomizeProvider, null, createElement(Shell)))); });
  await settle();
};

describe("the Dots profile card", () => {
  it("splits work from identity and keeps the schedule between main and one-off tasks", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    expect(card()!.querySelector("[data-bot-task-list]")).toBeNull();
    await act(async () => send!({ type: "toggleSettings", open: true, dotsWork: true }));
    await settle();
    expect(host.querySelector("[data-dots-open-profile], [data-dots-delete]")).toBeNull();
    const work = host.querySelector("[data-dots-work-card]")!;
    expect(work.textContent).toContain("Weekly tickets");
    expect(work.querySelector("[data-work-action=pause]")).toBeNull();
  });

  it("dates failed steps and pauses only the current direct conversation", async () => {
    active = true;
    interfaceLayoutChoice.set("dots");
    await render();
    await showWork();
    expect(card()!.querySelectorAll("time")).toHaveLength(2);
    expect(card()!.textContent).toMatch(/Measure.*Read.*Missing file.*Try again.*Pause.*Inventory.*Weekly tickets/);
    const requests = vi.spyOn(window, "fetch");
    try {
      await act(async () => card()!.querySelector<HTMLButtonElement>("[data-work-action=pause]")!.click());
      expect(requests).toHaveBeenCalledWith(`/api/bots/${fixture.bot.id}/interrupt`, expect.objectContaining({
        body: JSON.stringify({ threadId: fixture.bot.threadId, mainOnly: true }),
      }));
      expect(requests.mock.calls.some(([url]) => String(url).includes("/routines/"))).toBe(false);
    } finally { requests.mockRestore(); }
  });

  it("only stops and deletes the main thread after confirmation", async () => {
    active = true;
    interfaceLayoutChoice.set("dots");
    await render();
    await showWork();
    const requests = vi.spyOn(window, "fetch").mockImplementation(async () => json({ work: [] }));
    const remove = () => card()!.querySelector<HTMLButtonElement>("[data-work-action=delete]")!;
    const dialog = () => document.querySelector('[role="alertdialog"]');
    try {
      expect(remove()).toBeTruthy();
      await act(async () => remove().click());
      expect(dialog()?.textContent).toContain("Measure");
      await act(async () => dialog()!.querySelector("button")!.click());
      expect(dialog()).toBeNull();
      expect(requests).not.toHaveBeenCalled();
      await act(async () => remove().click());
      await act(async () => dialog()!.querySelector<HTMLButtonElement>("button:last-child")!.click());
      const base = `/api/bots/${fixture.bot.id}`;
      expect(requests.mock.calls.filter(([, init]) => init?.method === "DELETE" || init?.method === "POST")).toEqual([
        [base + "/interrupt", expect.objectContaining({ method: "POST", body: JSON.stringify({ threadId: fixture.bot.threadId, mainOnly: true }) })],
        [base + "/tasks/" + fixture.bot.threadId, expect.objectContaining({ method: "DELETE" })],
      ]);
    } finally { requests.mockRestore(); }
  });

  it("moves and hides the main task actions in Customize", async () => {
    active = true;
    interfaceLayoutChoice.set("dots");
    const layout = moveInZone(defaultUiLayout(), "botPanelButtons", "dotsPause", 0);
    setUiLayout(layout);
    await render();
    await showWork();
    expect(card()!.querySelector("[data-work-action]")?.getAttribute("data-work-action")).toBe("pause");
    await act(async () => setUiLayout(hideInZone(layout, "botPanelButtons", "dotsPause")));
    expect(card()!.querySelector("[data-work-action=pause]")).toBeNull();
    expect(card()!.querySelector("[data-work-action=retry]")).not.toBeNull();
    expect(card()!.querySelector("[data-work-action=delete]")).not.toBeNull();
    await act(async () => setUiLayout(hideInZone(layout, "botPanelButtons", "dotsDeleteTask")));
    expect(card()!.querySelector("[data-work-action=delete]")).toBeNull();
    expect(card()!.querySelector("[data-work-action=pause]")).not.toBeNull();
  });

  it("offers Call before Portrait in the default profile", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    expect(card()!.textContent).toMatch(/Name.*Call.*Portrait.*Contact details/);
  });

  it("lists available contact and computer actions in the profile", async () => {
    active = true;
    interfaceLayoutChoice.set("dots");
    await render();
    expect(card()!.textContent).toMatch(/Contact details.*Email.*Set up.*Texts.*Add.*Computers.*This computer.*Allow.*Studio.*Remove access/);
  });

  it("is the bot's panel under Dots: its face, name and state, Call, its computers without recent work", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const shown = card()!;
    expect(host.querySelector("aside[data-panel-bot]")).toBeNull();
    expect(shown.querySelector("[data-dots-card-head]")!.textContent).toContain(fixture.bot.name);
    expect(shown.querySelector(`[data-call-target="${fixture.bot.id}"]`)).not.toBeNull();
    expect(shown.querySelector('[data-bot-settings-section="computer"]')).not.toBeNull();
    expect(shown.querySelector('[data-bot-settings-section="task-list"]')).toBeNull();
    // the bot's page stays one click away, as the column's gear
    await act(async () => { shown.querySelector<HTMLButtonElement>("[data-bot-panel-gear]")!.click(); });
    expect(now!.personaEditor?.botId).toBe(fixture.bot.id);
  });

  it("shows the full role without a custom portrait and opens appearance editing", async () => {
    interfaceLayoutChoice.set("dots");
    const title = "Research and development lead for international collaboration and product strategy";
    const original = fixture.bot.title;
    try {
      fixture.bot.title = title;
      await render();
      const shown = card()!;
      expect(shown.querySelector("[data-dots-card-head]")!.textContent).toContain(title);
      await act(async () => { shown.querySelector<HTMLButtonElement>("[data-dots-appearance]")!.click(); });
      expect(now!.personaEditor).toMatchObject({ botId: fixture.bot.id, section: "appearance" });
    } finally {
      fixture.bot.title = original;
    }
  });

  it("groups contact separately and gives both edit actions an icon", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const contact = card()!.querySelector('[data-ui-movable="dotsContact"]');
    expect(contact?.querySelector("h3")?.textContent).toBe("Contact details");
    expect(contact?.textContent).toContain("Reach me");
    expect(card()!.querySelector("[data-dots-appearance] svg")).not.toBeNull();
  });

  it("moves both pill pairs and hides profile actions through panel preferences", async () => {
    interfaceLayoutChoice.set("dots");
    let layout = moveInZone(defaultUiLayout(), "botPanelButtons", "dotsAvatar", 0);
    layout = moveInZone(layout, "botPanelButtons", "dotsChannels", 0);
    setUiLayout(layout);
    await render();
    const pills = [...card()!.querySelectorAll('[data-ui-zone="botPanelButtons"][data-ui-movable]')];
    expect(pills.map((pill) => pill.getAttribute("data-ui-movable"))).toEqual(["close", "gear", "dotsAvatar", "dotsCall", "dotsChannels"]);
    for (const id of ["gear", "dotsAvatar", "dotsChannels"]) layout = hideInZone(layout, "botPanelButtons", id);
    layout = hideInZone(layout, "botPanelSections", "dotsDelete");
    await act(async () => { setUiLayout(layout); });
    expect(card()!.querySelector("[data-bot-panel-gear], [data-dots-appearance], [data-dots-delete]")).toBeNull();
    expect(card()!.textContent).not.toContain("Reach me");
    expect(card()!.querySelector("[data-call-target]")).not.toBeNull();
  });

  it("opens the shared channels and cancels deletion without closing the profile", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const shown = card()!;
    expect(shown.querySelector("[data-dots-card-head]")!.textContent).toContain(`@${fixture.bot.name.toLowerCase()}`);
    expect(shown.textContent).toContain("Reach me");
    await act(async () => { shown.querySelector<HTMLButtonElement>("[data-dots-delete]")!.click(); });
    const confirm = document.querySelector<HTMLButtonElement>("[data-confirm-action]")!;
    expect(confirm.closest('[role="alertdialog"]')!.textContent).toContain(fixture.bot.name);
    await act(async () => { confirm.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.querySelector("[data-confirm-action]")).toBeNull();
    expect(now!.settingsOpen).toBe(true);
  });

  it("on a Mac, this computer's own row follows the bot's computer", async () => {
    host_.platform = "darwin";
    interfaceLayoutChoice.set("dots");
    await render();
    const computers = card()!.querySelector("[data-dots-card-computers]")!;
    expect([...computers.querySelectorAll(":scope > [data-bot-settings-section], :scope > [data-settings-card]")].map((part) => part.getAttribute("data-bot-settings-section") ?? part.getAttribute("data-settings-card"))).toEqual(["computer", "computer.macControl"]);
  });

  it("keeps hidden the recent work the person hid in the panel's sections", async () => {
    setUiLayout(hideInZone(defaultUiLayout(), "botPanelSections", "taskList"));
    interfaceLayoutChoice.set("dots");
    await render();
    await showWork();
    expect(card()!.querySelector('[data-bot-settings-section="task-list"]')).toBeNull();
    expect(card()!.querySelector('[data-bot-settings-section="computer"]')).toBeNull();
  });

  it("keeps hidden the computers the person hid in the panel's sections, this computer's row with them", async () => {
    host_.platform = "darwin";
    setUiLayout(hideInZone(defaultUiLayout(), "botPanelSections", "computer"));
    interfaceLayoutChoice.set("dots");
    await render();
    expect(card()!.querySelector("[data-dots-card-computers]")).toBeNull();
    expect(card()!.querySelector('[data-bot-settings-section="computer"]')).toBeNull();
    expect(card()!.querySelector('[data-settings-card="computer.macControl"]')).toBeNull();
    await showWork();
    expect(card()!.querySelector('[data-bot-settings-section="task-list"]')).not.toBeNull();
  });

  it("moves and hides unfinished work separately from tasks", async () => {
    const layout = moveInZone(defaultUiLayout(), "botPanelSections", "unfinishedWork", 0);
    setUiLayout(layout);
    interfaceLayoutChoice.set("dots");
    await render();
    await showWork();
    expect(card()!.querySelector('[data-ui-zone="botPanelSections"][data-ui-movable]')?.getAttribute("data-ui-movable")).toBe("unfinishedWork");
    expect(card()!.querySelector('[data-bot-settings-section="unfinished-work"]')).not.toBeNull();
    await act(async () => setUiLayout(hideInZone(layout, "botPanelSections", "unfinishedWork")));
    expect(card()!.querySelector('[data-bot-settings-section="unfinished-work"]')).toBeNull();
    expect(card()!.querySelector('[data-bot-settings-section="task-list"]')).not.toBeNull();
  });

  it("draws its sections in the person's order, each a block of the panel's zone", async () => {
    setUiLayout(moveInZone(defaultUiLayout(), "botPanelSections", "taskList", 0));
    expect(getUiLayout().zones.botPanelSections.order[0]).toBe("taskList");
    interfaceLayoutChoice.set("dots");
    await render();
    const blocks = [...card()!.querySelectorAll('[data-ui-zone="botPanelSections"][data-ui-movable]')].map((block) => block.getAttribute("data-ui-movable"));
    expect(blocks).toEqual(["dotsProfile", "dotsContact", "computer", "desktopFolders", "dotsLibrary", "dotsDelete"]);
    const parts = [...card()!.querySelectorAll('[data-bot-settings-section="task-list"], [data-bot-settings-section="computer"]')].map((part) => part.getAttribute("data-bot-settings-section"));
    expect(parts).toEqual(["computer"]);
    await showWork();
    expect(card()!.querySelector("[data-bot-panel-sections] [data-ui-movable]")?.getAttribute("data-ui-movable")).toBe("taskList");
  });

  it("asks before removing a one-off task", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    await showWork();
    await act(async () => card()!.querySelector<HTMLButtonElement>("[data-bot-task-menu]")!.click());
    const remove = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(node => node.textContent === "Remove")!;
    await act(async () => remove.click());
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Weekly tickets");
    expect(card()!.textContent).toContain("Weekly tickets");
  });

  it("opens the bot's Library in place", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const library = card()!.querySelector<HTMLButtonElement>("[data-dots-card-library]")!;
    expect(library.getAttribute("aria-expanded")).toBe("false");
    expect(card()!.querySelector("[data-library]")).toBeNull();
    await act(async () => { library.click(); });
    await settle();
    expect(library.getAttribute("aria-expanded")).toBe("true");
    expect(card()!.querySelector("[data-library]")).not.toBeNull();
  });

  it("a click inside keeps it open, a click outside closes it", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    await press(card()!.querySelector("[data-dots-card-head]")!);
    expect(now!.settingsOpen).toBe(true);
    await press(host.querySelector("[data-outside]")!);
    expect(now!.settingsOpen).toBe(false);
  });

  it("stays open while the person customizes it, a press on the mode's bar included", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    await act(async () => { customize!.begin(); });
    await press(host.querySelector("[data-outside]")!);
    expect(now!.settingsOpen).toBe(true);
    await act(async () => { customize!.cancel(); });
    await press(host.querySelector("[data-outside]")!);
    expect(now!.settingsOpen).toBe(false);
  });

  it("Escape closes it, through the panel's own key handler", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    expect(card()).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(now!.settingsOpen).toBe(false);
  });

  it("Escape closes the call notice first, then the profile", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const call = card()!.querySelector<HTMLButtonElement>("[data-call-target]")!;
    await act(async () => { call.click(); });
    expect(call.getAttribute("aria-expanded")).toBe("true");
    const escape = () => act(async () => { call.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await escape();
    expect(call.getAttribute("aria-expanded")).toBe("false");
    expect(now!.settingsOpen).toBe(true);
    await escape();
    expect(now!.settingsOpen).toBe(false);
  });

  it("Escape closes the computer's menu first", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const more = card()!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!;
    await act(async () => { more.click(); });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => { more.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(now!.settingsOpen).toBe(true);
  });

  it("never sends a reading to the card: a page keeps its own window", async () => {
    const { registerSideHost, sidePanelReady } = await import("@/lib/open-page");
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    const release = registerSideHost("reader-bot");
    expect(sidePanelReady("reader-bot")).toBe(true);
    interfaceLayoutChoice.set("dots");
    expect(sidePanelReady("reader-bot")).toBe(false);
    release();
  });

  it("the default layout keeps the column", async () => {
    await render();
    expect(card()).toBeNull();
    expect(host.querySelector("aside[data-panel-bot]")).not.toBeNull();
  });
});
