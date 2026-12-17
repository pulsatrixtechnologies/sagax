// @vitest-environment happy-dom
// M-20261216-012, lot L1a: with the side-panel switch on, a plain opening of
// the bot panel lands on the Library tab; a link that names a section or the
// computer still lands on Activity; the header pill's round trip keeps the
// tab the opening synced. Off, everything is as before (Activity).
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { editBotFixture } from "@/gallery/edit-bot-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const fixture = editBotFixture(false);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const { StoreProvider, useStore } = await import("@/state/store");
const { BotSettingsDialog } = await import("./BotSettingsDialog");

let send: ((action: Action) => void) | null = null;
function Shell() {
  const { state, dispatch } = useStore();
  send = dispatch as (action: Action) => void;
  const { bot, neighbours } = fixture;
  useEffect(() => {
    send!({ type: "hydrate", bots: [bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    send!({ type: "select", id: bot.id } as never);
  }, []);
  const current = state.bots.find((candidate) => candidate.id === bot.id);
  return current ? createElement(BotSettingsDialog, { bot: current }) : null;
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const selectedTab = () => host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [data-panel-tab][aria-selected="true"]')?.getAttribute("data-panel-tab");

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    return Promise.resolve(fixture.answer(url.pathname) ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  send = null;
});

const render = async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
};

describe("bot panel opening tab", () => {
  it("off: a plain opening lands on Activity, as before", async () => {
    await render();
    expect(selectedTab()).toBe("activity");
    expect(host.querySelector("[data-library]")).toBeNull();
  });

  it("on: a plain opening lands on Library", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    expect(selectedTab()).toBe("library");
    expect(host.querySelector("[data-library]")).not.toBeNull();
  });

  it("on: a link that names the computer still lands on Activity", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    await act(async () => { send!({ type: "toggleComputer", open: true } as Action); });
    await settle();
    expect(selectedTab()).toBe("activity");
  });

  it("on: a link that names a section still lands on Activity", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    await act(async () => { send!({ type: "toggleSettings", open: true, section: "details" } as Action); });
    await settle();
    expect(selectedTab()).toBe("activity");
    expect(host.querySelector("[data-library]")).toBeNull();
  });

  it("on: the header pill's round trip reopens on the tab the opening recorded", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    await act(async () => {
      send!({ type: "rememberBotPanel" } as Action);
      send!({ type: "toggleSettings", open: false } as Action);
      send!({ type: "restoreBotPanel" } as Action);
    });
    await settle();
    expect(selectedTab()).toBe("library");
  });
});