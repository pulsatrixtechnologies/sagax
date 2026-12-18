// @vitest-environment happy-dom
// Interface presets, lot D5c (M-20261217-036, #8359): under the Dots layout
// (`panel: "card"`) the bot's panel is the profile card: the bot's face, name
// and state, Call, its computers, its recent work and its Library, each the
// piece the panel already has. A click outside closes it, one inside does
// not. The default layout keeps the column.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, AppState } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { editBotFixture } from "@/gallery/edit-bot-api";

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

const fixture = editBotFixture(false);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const { StoreProvider, useStore } = await import("@/state/store");
const { BotSettingsDialog } = await import("./BotSettingsDialog");

let send: ((action: Action) => void) | null = null;
let now: AppState | null = null;
function Shell() {
  const { state, dispatch } = useStore();
  send = dispatch as (action: Action) => void;
  now = state;
  const { bot, neighbours } = fixture;
  useEffect(() => {
    send!({ type: "hydrate", bots: [bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    send!({ type: "select", id: bot.id } as never);
    send!({ type: "toggleSettings", open: true });
  }, []);
  const current = state.bots.find((candidate) => candidate.id === bot.id);
  return current ? createElement("div", null, createElement("button", { type: "button", "data-outside": "" }, "outside"), createElement(BotSettingsDialog, { bot: current })) : null;
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const card = () => host.querySelector<HTMLElement>("[data-dots-profile-card]");
const press = async (node: Element) => { await act(async () => { node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); }); };

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    if (url.pathname.endsWith("/task-list")) return Promise.resolve(json({ tasks: [{ id: "task-1", botId: fixture.bot.id, title: "Weekly tickets", state: "doing", createdAt: 1, updatedAt: 2 }] }));
    return Promise.resolve(fixture.answer(url.pathname) ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
beforeEach(() => { localStorage.clear(); host_.platform = "other"; });
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  send = null;
  interfaceLayoutChoice.set("sagax");
});

const render = async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
};

describe("the Dots profile card", () => {
  it("is the bot's panel under Dots: its face, name and state, Call, its computers and its recent work", async () => {
    interfaceLayoutChoice.set("dots");
    await render();
    const shown = card()!;
    expect(host.querySelector("aside[data-panel-bot]")).toBeNull();
    expect(shown.querySelector("[data-dots-card-head]")!.textContent).toContain(fixture.bot.name);
    expect(shown.querySelector(`[data-call-target="${fixture.bot.id}"]`)).not.toBeNull();
    expect(shown.querySelector('[data-bot-settings-section="computer"]')).not.toBeNull();
    expect(shown.querySelector('[data-bot-settings-section="task-list"]')).not.toBeNull();
    // the bot's page stays one click away, as the column's gear
    await act(async () => { shown.querySelector<HTMLButtonElement>("[data-bot-panel-gear]")!.click(); });
    expect(now!.personaEditor?.botId).toBe(fixture.bot.id);
  });

  it("on a Mac, this computer's own row follows the bot's computer", async () => {
    host_.platform = "darwin";
    interfaceLayoutChoice.set("dots");
    await render();
    const computers = card()!.querySelector("[data-dots-card-computers]")!;
    expect([...computers.children].map((part) => part.getAttribute("data-bot-settings-section") ?? part.getAttribute("data-settings-card"))).toEqual(["computer", "computer.macControl"]);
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
